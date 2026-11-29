import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { MessageType, type HelloData, type TeammateState, type TeamState, type TeamTextData } from '@myagent/protocol';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import net from 'node:net';
import { AgentPaths } from '../core/agent-paths.js';
import { Runtime, type TeammateInfo } from '../core/runtime.js';
import type { ClientConnection } from '../realtime/client-connection.js';

// Agent Team: Team Lead 쪽입니다. 팀 만들기·지우기, Teammate 프로세스 띄우기·끄기, 일 보내기를 맡습니다. (교재 18.2절 AgentTeam)
//
//   사용자 ─ Team Lead 서버 :55558 (노이·시안의 대화방)
//              │ 같은 프로그램을 포트만 바꿔 한 번 더 실행(child_process.spawn)
//              ├─ Teammate alice :59000 ─┐
//              └─ Teammate bob   :59001 ─┤  각자 Team Lead의 /ws에 클라이언트로 접속해 일을 받고 보고한다
//                                         └  (교재는 파일 Mailbox를 3초마다 확인. 우리는 WebSocket으로 바로)
//
// Teammate는 프로세스라서 메모리와 Context가 저절로 나뉘고, 하나가 죽어도 나머지는 산다.
// 대가: Teammate 하나하나가 따로 API를 부른다. 셋이면 요청도 그만큼 늘어난다.
//
// 좀비 방지(Team Lead가 비정상으로 꺼져도 Teammate가 남지 않게):
//   - Team Lead가 정상으로 꺼지면 onApplicationShutdown에서 모두 끈다
//   - 강제로 꺼지면 Teammate 쪽 TeamLink가 (1) WebSocket이 끊기거나 (2) 부모 PID가 사라지면 스스로 꺼진다

interface Member {
  name: string;
  port: number;
  model: string;
  token: string;
  child: ChildProcess;
  status: TeammateState['status'];
  client?: ClientConnection; // 접속해서 토큰을 확인한 연결
  pending: string[]; //        접속하기 전에 보낸 일. 접속하면 차례대로 보낸다
  stopping?: boolean; //       shutdown·delete로 끄는 중(이때 꺼지는 건 정상)
}

const NAME = /^[A-Za-z0-9_-]{1,40}$/;
const FIRST_PORT = 59000;
const MODELS: Record<string, string> = { sonnet: 'claude-sonnet-5-5', opus: 'claude-opus-5-5', haiku: 'claude-haiku-5-5' };

@Injectable()
export class AgentTeam implements OnApplicationShutdown {
  private readonly log = new Logger(AgentTeam.name);
  private team?: { name: string; members: Map<string, Member> };
  private readonly listeners = new Set<() => void>();
  private readonly exitListeners = new Set<(name: string, code: number | null) => void>();

  onUnexpectedExit(listener: (name: string, code: number | null) => void): void {
    this.exitListeners.add(listener);
  }

  onChanged(listener: () => void): void {
    // 팀이 바뀌면(만들기, 띄우기, 상태 변화, 지우기) 화면의 탭을 고치려고 RealtimeServer가 구독합니다.
    this.listeners.add(listener);
  }

  private changed(): void {
    for (const l of this.listeners) l();
  }

  state(): TeamState | undefined {
    if (!this.team) return undefined;
    return {
      name: this.team.name,
      members: [...this.team.members.values()].map((m) => ({ name: m.name, port: m.port, model: m.model, status: m.status })),
    };
  }

  create(name: string): string {
    if (Runtime.isTeammate) throw new Error('Teammates cannot create teams.');
    if (!NAME.test(name)) throw new Error('Team name: 1-40 letters, digits, "-" or "_".');
    if (this.team) throw new Error(`Team "${this.team.name}" already exists. Delete it first.`);
    this.team = { name, members: new Map() };
    this.changed();
    return `Team "${name}" created.`;
  }

  async spawn(name: string, prompt: string, model = 'sonnet'): Promise<string> {
    // Teammate 하나를 띄웁니다. 같은 프로그램(process.argv[1])을 다른 포트로 실행하고, 첫 일로 prompt를 보냅니다.
    const team = this.requireTeam();
    if (!NAME.test(name) || name.toLowerCase() === 'leader') throw new Error('Teammate name: 1-40 letters, digits, "-" or "_" (not "leader").');
    if (team.members.has(name.toLowerCase())) throw new Error(`Teammate "${name}" already exists.`);
    const modelId = MODELS[model.toLowerCase()] ?? MODELS.sonnet;

    const taken = new Set([...team.members.values()].filter((m) => m.status !== 'exited').map((m) => m.port));
    const port = await freePort(FIRST_PORT, taken);
    // 이미 다른 Teammate에게 준 포트는 건너뛴다. 연달아 띄우면 앞 Teammate가 아직 포트를 잡기 전이라
    // "비어 있다"고 보여서 둘이 같은 포트를 받는다(실제로 겪은 경쟁 조건: 두 번째가 EADDRINUSE로 죽었다).
    const info: TeammateInfo = {
      team: team.name,
      name,
      leaderUrl: `ws://127.0.0.1:${Runtime.port}/ws`,
      token: randomUUID(),
      parentPid: process.pid,
      model: modelId,
    };
    const child = spawn(process.execPath, [process.argv[1], '--workspace', AgentPaths.rootPath], {
      env: { ...process.env, PORT: String(port), MYAGENT_TEAMMATE: JSON.stringify(info) },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const member: Member = { name, port, model: modelId, token: info.token, child, status: 'starting', pending: [prompt] };
    team.members.set(name.toLowerCase(), member);

    // Teammate의 콘솔 출력은 Team Lead 터미널에 [이름]을 붙여 보여 준다
    const pipe = (stream: NodeJS.ReadableStream | null) =>
      stream?.on('data', (b: Buffer) => b.toString().split(/\r?\n/).filter(Boolean).forEach((l) => this.log.log(`[${name}] ${l}`)));
    pipe(child.stdout);
    pipe(child.stderr);
    child.on('exit', (code) => {
      const expected = member.stopping;
      member.status = 'exited';
      member.client = undefined;
      this.log.log(`Teammate ${name} 종료 (code ${code ?? '?'})`);
      this.changed();
      if (!expected) for (const l of this.exitListeners) l(name, code);
      // 끄라고 하지 않았는데 꺼졌다. 기다리는 쪽(시안)이 모르고 계속 기다리지 않게 알린다.
    });

    this.changed();
    return `Teammate "${name}" spawned (${modelId}, port ${port}). It will start working on the prompt as soon as it connects. Its report will arrive in this chat as a line from "teammate ${name}".`;
  }

  message(name: string, text: string): string {
    const m = this.requireMember(name);
    if (m.status === 'exited') throw new Error(`Teammate "${name}" has exited.`);
    this.deliver(m, text);
    return `Sent to ${m.name}.`;
  }

  broadcast(text: string): string {
    const team = this.requireTeam();
    const alive = [...team.members.values()].filter((m) => m.status !== 'exited');
    for (const m of alive) this.deliver(m, text);
    return `Sent to ${alive.length} teammate(s).`;
  }

  shutdown(name: string): string {
    const m = this.requireMember(name);
    this.stop(m);
    return `Shutting down ${m.name}.`;
  }

  delete(): string {
    const team = this.requireTeam();
    for (const m of team.members.values()) this.stop(m);
    const name = team.name;
    this.team = undefined;
    this.changed();
    return `Team "${name}" deleted. All teammates are shutting down.`;
  }

  statusText(): string {
    const s = this.state();
    if (!s) return 'No team.';
    const rows = s.members.map((m) => `- ${m.name}: ${m.status} (${m.model}, port ${m.port})`);
    return `Team "${s.name}"\n${rows.join('\n') || '(no teammates)'}`;
  }

  // ── Teammate 연결 ──

  attach(client: ClientConnection, hello: HelloData): boolean {
    // Teammate 프로세스가 접속해 hello를 보냈다. 팀 이름·이름·토큰이 맞을 때만 받아들인다.
    const m = this.team?.name === hello.team ? this.team?.members.get((hello.name ?? '').toLowerCase()) : undefined;
    if (!m || !hello.token || hello.token !== m.token) return false;
    m.client = client;
    client.teammate = m.name;
    m.status = 'idle';
    this.log.log(`Teammate ${m.name} 연결됨`);
    for (const text of m.pending.splice(0)) this.deliver(m, text); // 접속하기 전에 쌓인 일(첫 프롬프트)을 보낸다
    this.changed();
    return true;
  }

  detach(client: ClientConnection): void {
    const m = this.findByClient(client);
    if (m) m.client = undefined;
  }

  reported(client: ClientConnection): string | undefined {
    // Teammate가 보고했다. 그 Teammate의 이름을 돌려준다(토큰을 확인한 연결만).
    const m = this.findByClient(client);
    if (!m) return undefined;
    m.status = 'idle';
    this.changed();
    return m.name;
  }

  onApplicationShutdown(): void {
    // Team Lead가 정상으로 꺼질 때 Teammate를 모두 끈다(좀비 방지 1).
    for (const m of this.team?.members.values() ?? []) m.child.kill();
  }

  // ── 안쪽 ──

  private deliver(m: Member, text: string): void {
    if (!m.client) {
      m.pending.push(text);
      return;
    }
    m.client.send<TeamTextData>(MessageType.TeamTask, { text });
    m.status = 'working';
    this.changed();
  }

  private stop(m: Member): void {
    if (m.status === 'exited') return;
    m.stopping = true;
    m.client?.send(MessageType.TeamShutdown);
    setTimeout(() => {
      if (m.status !== 'exited') m.child.kill(); // 3초 안에 스스로 꺼지지 않으면 끈다
    }, 3000);
  }

  private findByClient(client: ClientConnection): Member | undefined {
    return [...(this.team?.members.values() ?? [])].find((m) => m.client === client);
  }

  private requireTeam() {
    if (!this.team) throw new Error('No team. Use action "create" first.');
    return this.team;
  }

  private requireMember(name: string): Member {
    const m = this.requireTeam().members.get(name.toLowerCase());
    if (!m) throw new Error(`No teammate named "${name}".`);
    return m;
  }
}

function freePort(start: number, taken: Set<number>): Promise<number> {
  // start부터 하나씩 열어 보고, 비어 있는 첫 포트를 돌려준다(교재 18.2절 FindAvailablePort). taken은 건너뛴다.
  return new Promise((resolve, reject) => {
    const tryPort = (port: number) => {
      if (port > start + 200) return reject(new Error('No free port.'));
      if (taken.has(port)) return tryPort(port + 1);
      const server = net.createServer();
      server.once('error', () => tryPort(port + 1));
      server.listen(port, '127.0.0.1', () => server.close(() => resolve(port)));
    };
    tryPort(start);
  });
}
