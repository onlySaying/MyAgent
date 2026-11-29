import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { MessageType, type HelloData, type ServerEnvelope, type TeamTextData } from '@myagent/protocol';
import { AgentRunner } from '../agent/agent-runner.service.js';
import { Runtime } from '../core/runtime.js';

// Agent Team: Teammate 쪽입니다. Team Lead 서버에 WebSocket 클라이언트로 접속해 일을 받고 보고합니다. (교재 18.4절 Mailbox 폴링)
//
//   team.task      → 내 대화방에 "Team Lead: …" 메시지로 넣는다(내 AgentRunner 대기열)
//   한 차례가 끝남 → 그 차례의 답을 team.report로 보낸다(교재는 Teammate가 team Tool로 직접 보고. 우리는 자동으로)
//   team.shutdown  → 꺼진다
//
// 좀비 방지(교재 18.1절): Team Lead가 강제로 꺼지면
//   (1) WebSocket이 끊긴다 → 3초 뒤 꺼진다
//   (2) 부모 PID가 사라진다 → 3초마다 확인하다가 꺼진다
// 둘 중 하나만으로도 충분하지만 둘 다 둡니다. 소켓은 바로 알고, PID 확인은 소켓이 이상하게 남아 있을 때의 안전장치입니다.

@Injectable()
export class TeamLink implements OnApplicationBootstrap {
  private readonly log = new Logger(TeamLink.name);
  private socket?: WebSocket;
  private nextId = 0;

  constructor(private readonly runner: AgentRunner) {}

  onApplicationBootstrap(): void {
    const t = Runtime.teammate;
    if (!t) return; // Team Lead면 할 일이 없다

    const ws = new WebSocket(t.leaderUrl);
    this.socket = ws;
    ws.onopen = () => {
      this.send<HelloData>(MessageType.Hello, { client: 'teammate', team: t.team, name: t.name, token: t.token });
      this.log.log(`Team Lead에 연결: ${t.leaderUrl}`);
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as ServerEnvelope;
      if (msg.type === MessageType.TeamTask) this.runner.enqueue((msg.data as TeamTextData).text);
      else if (msg.type === MessageType.TeamShutdown) this.exit('Team Lead가 끄라고 했습니다.');
      else if (msg.type === MessageType.Error) this.exit(`Team Lead가 거절했습니다: ${JSON.stringify(msg.data)}`);
    };
    ws.onclose = () => setTimeout(() => this.exit('Team Lead와의 연결이 끊겼습니다.'), 3000);

    setInterval(() => this.send(MessageType.Ping), 20_000); // Team Lead는 60초 동안 조용한 연결을 끊는다
    setInterval(() => {
      try {
        process.kill(t.parentPid, 0); // 신호 0: 실제로 보내지 않고 "그 프로세스가 있나"만 본다
      } catch {
        this.exit('Team Lead 프로세스가 없습니다.');
      }
    }, 3000);

    this.runner.onConverseDone((text) => {
      // 한 차례 일을 마쳤다. 그 답을 Team Lead에게 보고한다.
      this.send<TeamTextData>(MessageType.TeamReport, { text: text || '(no text reply)' });
    });
  }

  private send<T>(type: string, data?: T): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ type, id: ++this.nextId, data }));
  }

  private exit(reason: string): never {
    this.log.log(`종료: ${reason}`);
    process.exit(0);
  }
}
