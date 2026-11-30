import { toFile } from '@anthropic-ai/sdk';
import type Anthropic from '@anthropic-ai/sdk';
import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { AgentSession } from '../../agent/agent-session.service.js';
import { AgentPaths } from '../../core/agent-paths.js';
import { ClaudeProvider } from '../../provider/claude/claude-provider.service.js';
import { AgentTool, ToolResult } from '../agent-tool.js';

// PPT·Excel·Word·PDF 파일을 말로 시켜서 읽거나 고칩니다. (Claude API의 Agent Skills)
//   1. 작업 폴더의 파일을 Files API로 올린다
//   2. Claude(Opus 5.5)에게 Anthropic이 만든 pptx·xlsx·docx·pdf 스킬과 코드 실행 도구를 주고 지시를 넘긴다.
//      Claude가 Anthropic 쪽 컨테이너 안에서 파이썬(python-pptx, openpyxl 등)으로 파일을 직접 고친다
//   3. 고친 파일을 받아 작업 폴더에 "이름_수정.확장자"로 저장한다(원본은 그대로). 슬라이드 미리보기 그림도 받아 둔다
// 노이·시안의 대화 모델이 파일 내부(XML)를 직접 다루지 않아도 된다. 결과로 바뀐 내용 요약·표·미리보기 주소를 돌려준다.
//
// 미리보기·받기 파일은 ~/.myagent/office/{id}/ 에 두고 /office/{id}/… 로 내보낸다(기기 인증을 거친다)

const Input = z.object({
  path: z.string().describe('Office file path relative to the workspace (.pptx, .xlsx, .docx, .pdf)'),
  instruction: z.string().describe('What to do with the file, in the user\'s words. Editing ("add a total row", "translate slide 3") or reading ("summarize this deck")'),
  edit: z.boolean().describe('true when the file should be changed and saved as a new file; false to only read and answer'),
});

const SKILL: Record<string, string> = { '.pptx': 'pptx', '.xlsx': 'xlsx', '.xlsm': 'xlsx', '.docx': 'docx', '.pdf': 'pdf' };
export const OFFICE_DIR = path.join(os.homedir(), '.myagent', 'office');
const MAX_BYTES = 30 * 1024 * 1024;
const MAX_ROUNDS = 8; // pause_turn(긴 작업이 중간에 멈춤)이면 같은 컨테이너로 이어서

@Injectable()
export class OfficeTool extends AgentTool<typeof Input> {
  private readonly log = new Logger(OfficeTool.name);
  readonly name = 'office';
  readonly kind = 'edit' as const;
  readonly description = `Reads or edits an Office/PDF file in the workspace (PowerPoint .pptx, Excel .xlsx, Word .docx, PDF) by instruction.
- The file is processed by a document-editing assistant with full Office tooling; you only describe the task.
- edit=true: the changed file is saved next to the original as "<name>_수정.<ext>" (the original is kept). Returns a summary of the changes, a preview, and the new path.
- edit=false: returns an answer about the file's content (summary, numbers, structure) without changing anything.
- Use this instead of read_file/write_file for these formats (they are binary).`;
  readonly inputSchema = Input;

  constructor(private readonly claude: ClaudeProvider) {
    super();
  }

  protected async run(args: z.infer<typeof Input>, _session: AgentSession, signal?: AbortSignal): Promise<ToolResult> {
    const full = AgentPaths.resolveInside(args.path);
    if (!full) return ToolResult.error(`Path is outside the workspace: ${args.path}`);
    if (!fs.existsSync(full)) return ToolResult.error(`File not found: ${args.path}`);
    const ext = path.extname(full).toLowerCase();
    const skill = SKILL[ext];
    if (!skill) return ToolResult.error(`Unsupported file type: ${ext} (pptx, xlsx, docx, pdf)`);
    const size = fs.statSync(full).size;
    if (size > MAX_BYTES) return ToolResult.error(`File is too large (${Math.round(size / 1e6)}MB, limit 30MB)`);

    const client = this.claude.anthropic;
    const id = randomUUID().slice(0, 8);
    const outDir = path.join(OFFICE_DIR, id);
    fs.mkdirSync(outDir, { recursive: true });
    const base = path.basename(full);
    const uploaded = await client.files.upload({ file: await toFile(fs.createReadStream(full), base) }, { signal });
    const made: string[] = []; // 받은 파일 id(나중에 지운다)

    try {
      const outName = `${path.basename(base, ext)}_수정${ext}`;
      const task = args.edit
        ? `The attached file is "${base}". Task: ${args.instruction}

Edit the file to do the task, keeping everything else (design, formatting, other sheets/slides) as it is.
Save the finished file to $OUTPUT_DIR/${outName} (or /tmp/outputs/${outName} if $OUTPUT_DIR is not set).
Then make a preview: convert the finished file to PDF with LibreOffice and render its pages to PNG images named page-1.png, page-2.png … (at most 12 pages, about 1200px wide, each cropped to its content with a small white margin so mostly-empty pages such as spreadsheets are not tiny) in the same output folder.
Finally answer in Korean, briefly: what you changed (a short list)${skill === 'xlsx' ? ', and the changed sheet\'s first rows (up to 15) as a Markdown table' : ''}.`
        : `The attached file is "${base}". ${args.instruction}
Do not modify the file. Answer in Korean, concisely.
Also make a preview of the file: convert it to PDF with LibreOffice (skip for PDF) and render its pages to PNG images named page-1.png, page-2.png … (at most 12 pages, about 1200px wide, each cropped to its content with a small white margin so mostly-empty pages such as spreadsheets are not tiny) in $OUTPUT_DIR (or /tmp/outputs).`;

      let messages: Anthropic.Beta.BetaMessageParam[] = [
        { role: 'user', content: [{ type: 'container_upload', file_id: uploaded.id }, { type: 'text', text: task }] },
      ];
      let container: string | undefined;
      const outputs = new Set<string>();
      let answer = '';
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const res = await client.beta.messages
          .stream(
            {
              model: 'claude-opus-5-5',
              max_tokens: 32000,
              output_config: { effort: 'medium' },
              container: { ...(container ? { id: container } : {}), skills: [{ type: 'anthropic', skill_id: skill, version: 'latest' }] },
              tools: [{ type: 'code_execution_20260521', name: 'code_execution' }],
              betas: ['code-execution-2025-08-25'],
              messages,
            },
            { signal },
          )
          .finalMessage();
        container = res.container?.id ?? container;
        for (const b of res.content) collectFiles(b, outputs);
        answer = res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map((b) => b.text).join('\n').trim() || answer;
        if (res.stop_reason === 'refusal') return ToolResult.error('The document assistant declined this request.');
        if (res.stop_reason !== 'pause_turn') break;
        messages = [...messages, { role: 'assistant', content: res.content }]; // 멈춘 데서 이어서
      }

      // 결과 파일 받기
      let saved = '';
      let dl = ''; // 받기 링크로 줄 파일(~/.myagent/office/{id}/ 안의 이름)
      const previews: string[] = [];
      // 같은 이름이 여러 번 나올 수 있다(중간에 한 번 저장하고 마지막에 다시 저장). 이름마다 마지막 것만
      const latest = new Map<string, string>();
      for (const fid of outputs) {
        made.push(fid);
        latest.set((await client.files.retrieveMetadata(fid, {}, { signal })).filename, fid);
      }
      for (const [name, fid] of latest) {
        const bytes = Buffer.from(await (await client.files.download(fid, {}, { signal })).arrayBuffer());
        const local = path.join(outDir, safeName(name));
        fs.writeFileSync(local, bytes);
        if (/^(page|slide)-\d+\.png$/i.test(name)) previews.push(name);
        else if (args.edit && path.extname(name).toLowerCase() === ext) {
          const target = uniquePath(path.join(path.dirname(full), outName));
          fs.writeFileSync(target, bytes);
          saved = path.relative(AgentPaths.rootPath, target).replace(/\\/g, '/');
          dl = safeName(name);
        }
      }
      previews.sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
      if (args.edit && !saved) return ToolResult.error(`The file was not produced. Assistant said:\n${answer}`);

      // 링크 줄을 먼저: 화면 기록은 결과를 4000자에서 자르므로 긴 요약(Excel 표) 뒤에 두면 잘린다
      const lines = [
        saved ? `저장: ${saved} (원본 ${args.path}는 그대로)` : '',
        dl ? `받기: /office/${id}/${encodeURIComponent(dl)}` : '',
        ...previews.map((p) => `미리보기: /office/${id}/${p}`),
        answer,
      ];
      return ToolResult.success(lines.filter(Boolean).join('\n'));
    } catch (e) {
      this.log.warn(`office 실패: ${e instanceof Error ? e.message : String(e)}`);
      return ToolResult.error(`Office task failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      // Anthropic 쪽에 올린 파일은 지운다(받아 둔 것만 남긴다)
      for (const fid of [uploaded.id, ...made]) void client.files.delete(fid).catch(() => {});
    }
  }
}

function collectFiles(block: unknown, out: Set<string>): void {
  // 코드 실행 결과 안의 파일(bash_code_execution_output 등)을 모두 찾는다. 결과 모양이 바뀌어도 되게 안쪽을 훑는다
  if (Array.isArray(block)) return block.forEach((b) => collectFiles(b, out));
  if (block && typeof block === 'object') {
    const o = block as Record<string, unknown>;
    if (typeof o.file_id === 'string' && typeof o.type === 'string' && o.type.endsWith('_output')) out.add(o.file_id);
    for (const v of Object.values(o)) if (v && typeof v === 'object') collectFiles(v, out);
  }
}

function safeName(name: string): string {
  return path.basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
}

function uniquePath(p: string): string {
  if (!fs.existsSync(p)) return p;
  const ext = path.extname(p);
  const stem = p.slice(0, -ext.length);
  for (let i = 2; ; i++) if (!fs.existsSync(`${stem}${i}${ext}`)) return `${stem}${i}${ext}`;
}
