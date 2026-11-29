import fs from 'node:fs';
import path from 'node:path';
import { AgentPaths } from '../core/agent-paths.js';
import type { AgentHub } from '../agent/agent-hub.service.js';
import type { AgentMiddleware, Handler, RoomInput } from '../agent/middleware.js';

// @ Mention을 서버에서 풀어 줍니다. (교재 15장의 확장: Claude Code처럼 파일 내용을 첨부)
//
// 교재(15장)는 @로 고른 경로 글자만 넣고, Model이 필요하면 read_file로 읽게 합니다.
// Claude Code는 파일을 멘션하면 내용을 바로 넣어 read_file 왕복을 아낍니다. 둘을 섞었습니다.
//
//   @노이, @시안           그 에이전트가 먼저 말한다. 첫 차례는 감독(보조 Model)에게 묻지 않는다
//   @작은 텍스트 파일       내용을 첨부한다 (300줄·20KB 이하)
//   @큰 파일, 이진 파일     경로와 크기만 알린다. 필요하면 read_file로 읽으라고
//   @폴더                  폴더 안 목록(최대 100개)을 첨부한다
//
// 첨부는 대화방의 말(room)에 섞지 않고, 처음 말하는 에이전트 한 명에게만 붙입니다.
// 노이와 시안은 대화 기록이 따로라, 둘 다에게 넣으면 그 뒤 모든 요청에서 비용이 두 배가 되기 때문입니다.
//
// 13장 Middleware Pipeline에 관문 하나를 더 끼운 것이라, 대화 쪽 코드는 거의 건드리지 않았습니다.

const MAX_LINES = 300;
const MAX_BYTES = 20_000;
const MAX_LIST = 100;

export class MentionMiddleware implements AgentMiddleware {
  constructor(private readonly agents: AgentHub) {}

  async invoke(input: RoomInput, next: Handler): Promise<void> {
    if (input.from) return next(input); // Teammate의 보고 속 @는 사용자의 Mention이 아니다
    const text = input.modelText ?? input.text;
    const tokens = [...text.matchAll(/(?:^|\s)@(\S+)/g)].map((m) => m[1]);
    if (tokens.length === 0) return next(input);

    const addressed: string[] = [];
    const parts: string[] = [];
    for (const token of tokens) {
      const agent = this.agents.all().find((a) => a.profile.name === token || a.id === token.toLowerCase());
      if (agent) {
        if (!addressed.includes(agent.id)) addressed.push(agent.id);
        continue;
      }
      const part = describe(token);
      if (part) parts.push(part);
    }

    return next({
      ...input,
      addressed: addressed.length > 0 ? addressed : input.addressed,
      attachment: parts.length > 0 ? wrap(parts) : input.attachment,
    });
  }
}

function describe(rel: string): string | undefined {
  const full = AgentPaths.resolveInside(rel);
  if (!full || AgentPaths.isInConfigDir(full)) return undefined; // 작업 폴더 밖, .myagent 안은 붙이지 않는다
  let stat: fs.Stats;
  try {
    stat = fs.statSync(full);
  } catch {
    return undefined; // 없는 경로면 그냥 글자로 둔다
  }

  if (stat.isDirectory()) {
    const entries = fs
      .readdirSync(full, { withFileTypes: true })
      .filter((e) => !e.name.startsWith('.'))
      .slice(0, MAX_LIST)
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
    return `Directory listing of ${rel}:\n${entries.join('\n') || '(empty)'}`;
  }

  const sizeNote = `${rel} (${stat.size.toLocaleString()} bytes)`;
  if (stat.size > MAX_BYTES) return `${sizeNote}: too large to attach. Use read_file if you need it.`;
  const buf = fs.readFileSync(full);
  if (buf.includes(0)) return `${sizeNote}: binary file, not attached.`;
  const content = buf.toString('utf8').replace(/^﻿/, '');
  const lines = content.split(/\r?\n/);
  if (lines.length > MAX_LINES) return `${sizeNote}: ${lines.length} lines, too long to attach. Use read_file if you need it.`;
  return `Contents of ${rel}:\n\`\`\`\n${content.trimEnd()}\n\`\`\``;
}

function wrap(parts: string[]): string {
  return `<system-reminder>
The user mentioned these with @. Their current contents are below, so you do not need to read them again
unless you change them or they may have changed since.

${parts.join('\n\n')}
</system-reminder>`;
}
