import { Injectable, Logger } from '@nestjs/common';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { AgentSession } from '../../agent/agent-session.service.js';
import { ClaudeProvider } from '../../provider/claude/claude-provider.service.js';
import { AgentTool, ToolResult } from '../agent-tool.js';

// 주인님 PC를 대신 만지는 Tool입니다. (Windows)
//   open   : 프로그램·폴더·파일·웹 주소 열기 ("메모장", "C:\\Users\\…\\Downloads", "https://…")
//   volume : 소리 크기(0~100), 음소거·해제
//   screen : 지금 화면을 찍어서 보고 답한다("이거 뭐야?", "이 오류 뭐야?"). 그림은 Claude(Opus)가 보고 글로 돌려준다
// 분류는 other: 늘 허락을 묻는다(화면에는 개인 정보가 있을 수 있고, 프로그램 실행은 PC를 바꾼다).
// 찍은 화면은 ~/.myagent/screens/ 에 남긴다(최근 20장만).

const Input = z.object({
  action: z.enum(['open', 'volume', 'screen']),
  target: z.string().optional().describe('open: program name, folder/file path, or URL'),
  level: z.number().min(0).max(100).optional().describe('volume: 0-100'),
  mute: z.boolean().optional().describe('volume: true to mute, false to unmute'),
  question: z.string().optional().describe("screen: what the user wants to know about the screen, in the user's words"),
});

const SCREENS = path.join(os.homedir(), '.myagent', 'screens');
// 프로그램 이름 → 실제 실행 이름(자주 쓰는 것만. 나머지는 Windows가 찾게 그대로 넘긴다)
const APPS: Record<string, string> = {
  메모장: 'notepad', 계산기: 'calc', 그림판: 'mspaint', 탐색기: 'explorer', 파일탐색기: 'explorer', 크롬: 'chrome', 엣지: 'msedge',
  작업관리자: 'taskmgr', 설정: 'ms-settings:', 명령프롬프트: 'cmd', 파워셸: 'powershell', vscode: 'code', 'vs code': 'code',
};

@Injectable()
export class PcTool extends AgentTool<typeof Input> {
  private readonly log = new Logger(PcTool.name);
  readonly name = 'pc';
  readonly kind = 'other' as const;
  readonly description = `Controls the user's Windows PC.
- action "open": opens a program, folder, file, or URL (target). E.g. "메모장", "C:\\\\Users\\\\me\\\\Downloads", "https://youtube.com".
- action "volume": sets the speaker volume (level 0-100) and/or mute (true/false).
- action "screen": takes a screenshot of the main monitor and answers the question about it (what is on screen, explain an error, etc.). Use when the user says "이거 뭐야", "화면 봐 줘", "이 오류 뭐야".`;
  readonly inputSchema = Input;

  constructor(private readonly claude: ClaudeProvider) {
    super();
  }

  protected async run(args: z.infer<typeof Input>, _session: AgentSession, signal?: AbortSignal): Promise<ToolResult> {
    if (process.platform !== 'win32') return ToolResult.error('This tool works only on Windows.');
    if (args.action === 'open') return this.open(args.target);
    if (args.action === 'volume') return this.volume(args.level, args.mute);
    return this.screen(args.question ?? '화면에 뭐가 있는지 설명해 줘', signal);
  }

  private async open(target?: string): Promise<ToolResult> {
    const t = target?.trim();
    if (!t) return ToolResult.error('target is required for open.');
    if (/^[a-z]:[\\/]/i.test(t) || t.startsWith('\\\\')) {
      if(!fs.existsSync(t)) return ToolResult.error('Path not found: '+t);
      // Pass the literal path as data so document names containing &, %, or parentheses still open.
      const command = "$ErrorActionPreference='Stop'; $p=[Diagnostics.ProcessStartInfo]::new(); $p.FileName=$env:MYAGENT_OPEN_PATH; $p.UseShellExecute=$true; [void][Diagnostics.Process]::Start($p)";
      const r=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{MYAGENT_OPEN_PATH:t});
      return r.code===0?ToolResult.success('Opened '+t):ToolResult.error(r.err||'파일을 열지 못했어요.');
    }
    // cmd의 start로 연다. cmd가 특수문자(& | < > ^ % ")를 명령으로 해석하므로 막는다(다른 명령이 끼어들지 못하게)
    if (/[&|<>^%"\r\n]/.test(t)) return ToolResult.error('target contains characters that are not allowed (& | < > ^ % ").');
    const exe = APPS[t.toLowerCase().replace(/\s+/g, '')] ?? APPS[t.toLowerCase()] ?? t;
    const isUrl = /^https?:\/\//i.test(exe);
    const isPath = /^[a-z]:\\/i.test(exe) || exe.startsWith('\\\\');
    if (isPath && !fs.existsSync(exe)) return ToolResult.error(`Path not found: ${exe}`);
    if (!isUrl && !isPath && !/^[\w .:+-]+$/.test(exe)) return ToolResult.error(`Not a program name, path, or URL: ${t}`);
    const r = await run('cmd.exe', ['/d', '/s', '/c', `start "" "${exe}"`]);
    if (r.code !== 0) return ToolResult.error(`Could not open ${t}: ${r.err || r.out}`.trim());
    this.log.log(`열기: ${exe}`);
    return ToolResult.success(`Opened ${t}${exe !== t ? ` (${exe})` : ''}.`);
  }

  private async volume(level?: number, mute?: boolean): Promise<ToolResult> {
    if (level === undefined && mute === undefined) return ToolResult.error('Give level (0-100) or mute.');
    const ps = `${AUDIO_CS}
${level !== undefined ? `[Audio]::SetVolume(${(level / 100).toFixed(2)})` : ''}
${mute !== undefined ? `[Audio]::SetMute($${mute})` : ''}
"{0} {1}" -f [math]::Round([Audio]::GetVolume()*100), [Audio]::GetMute()`;
    const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
    if (r.code !== 0) return ToolResult.error(`Volume change failed: ${r.err.slice(0, 300)}`);
    const [vol, muted] = r.out.trim().split(/\s+/);
    return ToolResult.success(`Volume is now ${vol}%${muted === 'True' ? ' (muted)' : ''}.`);
  }

  private async screen(question: string, signal?: AbortSignal): Promise<ToolResult> {
    fs.mkdirSync(SCREENS, { recursive: true });
    const file = path.join(SCREENS, `screen-${Date.now()}.png`);
    // 주 모니터를 찍고, 가로 1600px보다 크면 줄인다(그림을 보는 Model의 크기 제한·비용)
    const ps = `Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$w = [math]::Min(1600, $b.Width); $h = [int]($b.Height * $w / $b.Width)
$out = New-Object System.Drawing.Bitmap $bmp, $w, $h
$out.Save('${file.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)`;
    const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', ps]);
    if (r.code !== 0 || !fs.existsSync(file)) return ToolResult.error(`Screenshot failed: ${r.err.slice(0, 300)}`);
    prune();

    const res = await this.claude.anthropic.messages.create(
      {
        model: 'claude-opus-5-5',
        max_tokens: 2000,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: 'image/png', data: fs.readFileSync(file).toString('base64') } },
              { type: 'text', text: `This is a screenshot of the user's PC screen right now. The user asks: "${question}"\nAnswer in Korean, concretely (quote error messages and names exactly as shown). If something important is unreadable, say so. Do not describe personal information (messages, passwords, account numbers) beyond what the question needs.` },
            ],
          },
        ],
      },
      { signal },
    );
    const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim();
    return ToolResult.success(`[화면을 보고 답함: ${file}]\n${text}`);
  }
}

// 지금 주인님이 보고 있는 창(맨 앞 창의 제목·프로그램)과 열려 있는 창 목록. 화면을 찍지 않고 글자만 본다 → read(묻지 않음)
// "이거 도와줘"가 무엇을 가리키는지, 지금 뭘 하는 중인지 알기 위한 것. 창 제목만이고 내용은 보지 않는다
const NoInput = z.object({});

@Injectable()
export class PcContextTool extends AgentTool<typeof NoInput> {
  readonly name = 'pc_context';
  readonly kind = 'read' as const;
  readonly description = `Tells what the user is doing on the PC right now: the foreground window (title and program) and the titles of other open windows. Text only, no screenshot.
Use it when the user says "이거", "지금 하는 거", "이 파일" without saying what, or before offering help that depends on what they are working on. Do not call it on every message.`;
  readonly inputSchema = NoInput;

  protected async run(): Promise<ToolResult> {
    if (process.platform !== 'win32') return ToolResult.error('This tool works only on Windows.');
    const ps = `Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class Fg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
}
'@
$h = [Fg]::GetForegroundWindow(); $sb = New-Object System.Text.StringBuilder 512; [void][Fg]::GetWindowText($h, $sb, 512)
$procId = 0; [void][Fg]::GetWindowThreadProcessId($h, [ref]$procId)
$fg = (Get-Process -Id $procId -ErrorAction SilentlyContinue).ProcessName
[Console]::OutputEncoding = [Text.Encoding]::UTF8
"FRONT|$fg|$($sb.ToString())"
Get-Process | Where-Object { $_.MainWindowTitle -and $_.ProcessName -ne 'NoiSian' } | Select-Object -First 15 | ForEach-Object { "WIN|$($_.ProcessName)|$($_.MainWindowTitle)" }`;
    const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
    if (r.code !== 0) return ToolResult.error(`창 정보를 읽지 못했습니다: ${r.err.slice(0, 200)}`);
    const lines = r.out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const front = lines.find((l) => l.startsWith('FRONT|'))?.split('|') ?? [];
    const wins = lines.filter((l) => l.startsWith('WIN|')).map((l) => l.split('|')).map(([, p, ...t]) => `- ${p}: ${t.join('|').slice(0, 100)}`);
    return ToolResult.success(`맨 앞 창: ${front[1] || '(알 수 없음)'}: ${front.slice(2).join('|').slice(0, 120) || '(제목 없음)'}\n열려 있는 창:\n${wins.join('\n') || '(없음)'}`);
  }
}

function run(cmd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) =>
    execFile(cmd, args, { env:env ? {...process.env,...env} : undefined, timeout: 30_000, windowsHide: true, windowsVerbatimArguments: cmd === 'cmd.exe' }, (e, out, err) =>
      resolve({ code: e ? ((e as { code?: number }).code ?? 1) : 0, out: String(out), err: String(err) }),
    ),
  );
}

function prune(): void {
  const files = fs.readdirSync(SCREENS).filter((f) => f.endsWith('.png')).sort();
  for (const f of files.slice(0, Math.max(0, files.length - 20))) fs.rmSync(path.join(SCREENS, f), { force: true });
}

// Windows 소리 크기(Core Audio). PowerShell에는 기본 명령이 없어서 C#으로 부른다
const AUDIO_CS = `Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume { int f(); int g(); int h(); int i(); int SetMasterVolumeLevelScalar(float l, Guid c); int j(); int GetMasterVolumeLevelScalar(out float l); int k(); int m(); int n(); int o(); int SetMute([MarshalAs(UnmanagedType.Bool)] bool b, Guid c); int GetMute(out bool b); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid id, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int f(); int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice d); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator { }
public static class Audio {
  static IAudioEndpointVolume V() { var e = (IMMDeviceEnumerator)(new MMDeviceEnumerator()); IMMDevice d; e.GetDefaultAudioEndpoint(0, 1, out d); var id = typeof(IAudioEndpointVolume).GUID; object o; d.Activate(ref id, 23, IntPtr.Zero, out o); return (IAudioEndpointVolume)o; }
  public static void SetVolume(float l) { V().SetMasterVolumeLevelScalar(l, Guid.Empty); }
  public static float GetVolume() { float l; V().GetMasterVolumeLevelScalar(out l); return l; }
  public static void SetMute(bool b) { V().SetMute(b, Guid.Empty); }
  public static bool GetMute() { bool b; V().GetMute(out b); return b; }
}
'@`;
