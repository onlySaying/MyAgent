import { Injectable, Logger } from '@nestjs/common';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { AgentPaths } from '../core/agent-paths.js';
import type { Agent } from '../agent/agent.js';
import { AffinityService, LEVEL_NAMES } from '../memory/affinity.service.js';

// 캐릭터를 입체적으로 만드는 두 가지 메모입니다. 캐릭터 챗(Character.AI 등)에서 쓰는 기법을 가져왔습니다.
//
// 1. 로어북(Lorebook): {작업 폴더}/.myagent/lore/*.md
//    배경 설정을 지침에 늘 넣어 두면 캐릭터가 그 얘기만 하게 된다(민트초코를 매번 꺼내던 것과 같은 원인).
//    그래서 새로 들은 말에 키워드가 있을 때만, 그 에이전트에게만 꺼내 준다. 같은 메모는 한동안 다시 넣지 않는다.
//      ---
//      keywords: [어디서, 처음, 기억]     # 하나라도 들어 있으면
//      agents: [sian]                     # 이 에이전트에게만(없으면 모두)
//      cooldown: 30                       # 넣은 뒤 방 대화 30줄 동안은 다시 넣지 않는다(기본 30)
//      ---
//      본문
//
// 2. 작가 노트(Author's Note): {작업 폴더}/.myagent/agents/{id}.note.md
//    대화가 길어지면 맨 앞 페르소나에서 멀어져 캐릭터가 흐려진다. 그 에이전트의 차례 몇 번마다(기본 6) 짧은 상기를 넣는다.
//      ---
//      every: 6
//      ---
//      본문
//
// 둘 다 그 차례의 대화 중간 system 메시지(span.systemNote)로 들어간다. 11장 Mode 안내와 같은 자리라
// 대화 기록에 덧붙기만 하고, 앞부분 캐시는 그대로다. 파일은 부를 때마다 읽어서 고치면 다음 차례부터 반영된다.

interface LoreEntry {
  name: string;
  keywords: string[];
  agents?: string[];
  cooldown: number;
  body: string;
}

const DEFAULT_COOLDOWN = 30;
const DEFAULT_EVERY = 6;

@Injectable()
export class CharacterNotes {
  private readonly log = new Logger(CharacterNotes.name);
  private readonly lastLore = new Map<string, number>(); //  "agentId:파일" → 넣었을 때의 방 대화 줄 수
  private readonly turns = new Map<string, number>(); //     agentId → 지난 작가 노트 뒤로 몇 번 말했나
  private readonly shownLevel = new Map<string, number>(); // agentId → 마지막으로 알려 준 호감도 단계

  constructor(private readonly affinity: AffinityService) {}

  notesFor(agent: Agent, heard: string, roomLength: number): string | undefined {
    const parts: string[] = [];

    const lore = this.matchLore(agent.id, heard, roomLength);
    if (lore.length > 0)
      parts.push(
        `## Character lore (only for you, ${agent.profile.name}; triggered by what was just said)\n` +
          `Use this only if it fits naturally. Never quote it or mention that you have notes.\n\n` +
          lore.map((e) => e.body).join('\n\n'),
      );

    const note = this.authorNote(agent);
    if (note) parts.push(`## Author's note (stay in character)\n\n${note}`);

    const clock = this.clock(agent);
    if (clock) parts.push(clock);

    const bond = this.bond(agent);
    if (bond) parts.push(bond);

    return parts.length > 0 ? parts.join('\n\n') : undefined;
  }

  private bond(agent: Agent): string | undefined {
    // 호감도 단계가 바뀌었을 때만(처음 켜졌을 때 포함) 알려 준다. 친해질수록 말투가 조금씩 풀리게
    const a = this.affinity.get(agent.id);
    if (this.shownLevel.get(agent.id) === a.level) return undefined;
    this.shownLevel.set(agent.id, a.level);
    return `## Relationship with 주인님\n\nAffinity level ${a.level}/6 (${LEVEL_NAMES[a.level - 1]}), ${a.days} days together, petted ${a.pets} times.
Let this shape warmth subtly (higher = more relaxed, more inside jokes, more honest feelings). Never mention numbers or "affinity".`;
  }

  private readonly lastClock = new Map<string, number>();

  private clock(agent: Agent): string | undefined {
    // 지금 시각. 캘린더·할 일(Google MCP)에 "내일 3시"를 넣으려면 오늘이 며칠인지 알아야 한다.
    // 10분 넘게 지났을 때만 다시 알려 준다(대화 기록에 덧붙는 글이라 앞부분 캐시는 그대로)
    const now = Date.now();
    if (now - (this.lastClock.get(agent.id) ?? 0) < 10 * 60_000) return undefined;
    this.lastClock.set(agent.id, now);
    const fmt = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Seoul' }).format(now);
    return `## Current time\n\n${fmt} (Asia/Seoul). Use this for dates like "내일", "다음 주".`;
  }

  private matchLore(agentId: string, heard: string, roomLength: number): LoreEntry[] {
    const text = heard.toLowerCase();
    const hits: LoreEntry[] = [];
    for (const e of this.readLore()) {
      if (e.agents && !e.agents.includes(agentId)) continue;
      if (!e.keywords.some((k) => text.includes(k.toLowerCase()))) continue;
      const key = `${agentId}:${e.name}`;
      const last = this.lastLore.get(key);
      if (last !== undefined && roomLength - last < e.cooldown) continue; // 방금 넣었다
      this.lastLore.set(key, roomLength);
      hits.push(e);
    }
    return hits;
  }

  private authorNote(agent: Agent): string | undefined {
    const file = path.join(AgentPaths.configDir, 'agents', `${agent.id}.note.md`);
    if (!fs.existsSync(file)) return undefined;
    const { meta, body } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
    const every = Number(meta.every) > 0 ? Number(meta.every) : DEFAULT_EVERY;
    const n = this.turns.get(agent.id) ?? every; // 서버를 켠 뒤 첫 차례에는 넣는다
    if (n < every) {
      this.turns.set(agent.id, n + 1);
      return undefined;
    }
    this.turns.set(agent.id, 1);
    return body || undefined;
  }

  private readLore(): LoreEntry[] {
    const dir = path.join(AgentPaths.configDir, 'lore');
    if (!fs.existsSync(dir)) return [];
    const out: LoreEntry[] = [];
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md')).sort()) {
      try {
        const { meta, body } = parseFrontmatter(fs.readFileSync(path.join(dir, f), 'utf8'));
        const keywords = Array.isArray(meta.keywords) ? meta.keywords.map(String).filter(Boolean) : [];
        if (keywords.length === 0 || !body) continue;
        out.push({
          name: f,
          keywords,
          agents: Array.isArray(meta.agents) ? meta.agents.map(String) : undefined,
          cooldown: Number(meta.cooldown) > 0 ? Number(meta.cooldown) : DEFAULT_COOLDOWN,
          body,
        });
      } catch (e) {
        this.log.warn(`로어 파일을 읽지 못했습니다(${f}): ${(e as Error).message}`);
      }
    }
    return out;
  }
}

function parseFrontmatter(raw: string): { meta: Record<string, unknown>; body: string } {
  const text = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!m) return { meta: {}, body: text.trim() };
  return { meta: (YAML.parse(m[1]) as Record<string, unknown>) ?? {}, body: m[2].trim() };
}
