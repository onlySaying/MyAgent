import { Logger } from '@nestjs/common';
import fs from 'node:fs';
import path from 'node:path';
import { AgentPaths } from '../core/agent-paths.js';
import type { AgentProfile } from '../core/agent-settings.js';

// Instruction File(Memory File)을 읽어 대화 맨 앞에 넣을 글로 만듭니다. (교재 12장 MyAgentMd)
//
// 교재는 작업 폴더의 MYAGENT.md 하나만 읽지만, 12.0절 끝의 "계층"처럼 여러 파일을 이어 붙입니다.
//
//   종류      위치                                  누가 읽나
//   페르소나  {작업 폴더}/.myagent/agents/noi.md     그 에이전트만 (settings.json의 agents[].instructions)
//   사용자    ~/.myagent/MYAGENT.md                 모든 에이전트, 모든 작업 폴더 (내 개인 취향)
//   프로젝트  {작업 폴더}/MYAGENT.md                 모든 에이전트 (이 작업 폴더의 규칙)
//
// 노이와 시안은 System Prompt·프로젝트 지침이 같고 페르소나만 다릅니다.
// 페르소나를 .myagent 폴더에 두는 이유: 파일 Tool은 .myagent 안을 고치지 못하므로(8.4절), 에이전트가 자기 성격을 바꿀 수 없습니다.
//
// 부를 때마다 읽습니다. 그래서 파일을 고치면 서버를 다시 켜지 않아도 다음 메시지부터 반영됩니다.

export type InstructionKind = 'persona' | 'user' | 'project';

export interface InstructionFile {
  kind: InstructionKind;
  path: string;
  content: string;
}

const log = new Logger('InstructionFiles');
const warned = new Set<string>();

const DESCRIPTION: Record<InstructionKind, (name: string) => string> = {
  persona: (name) => `persona of ${name}, written by the user. This defines who you are and how you talk`,
  user: () => "user's private global instructions for all projects",
  project: () => 'project instructions, checked into the codebase',
};

export function instructionPaths(profile: AgentProfile): { kind: InstructionKind; path: string }[] {
  // 읽을 후보 경로입니다. 순서가 곧 대화에 들어가는 순서입니다(페르소나 → 사용자 → 프로젝트).
  // "나는 누구인가"를 먼저 읽고, 그다음 "이 사람과 이 폴더의 규칙"을 읽게 합니다.
  const list: { kind: InstructionKind; path: string }[] = [];
  if (profile.instructions) list.push({ kind: 'persona', path: path.resolve(AgentPaths.configDir, profile.instructions) });
  list.push({ kind: 'user', path: path.join(AgentPaths.userConfigDir, 'MYAGENT.md') });
  list.push({ kind: 'project', path: path.join(AgentPaths.rootPath, 'MYAGENT.md') });
  return list;
}

export function readInstructionFiles(profile: AgentProfile): InstructionFile[] {
  const files: InstructionFile[] = [];
  for (const { kind, path: p } of instructionPaths(profile)) {
    if (!fs.existsSync(p)) continue; // 없어도 된다
    const content = fs.readFileSync(p, 'utf8').replace(/^﻿/, '').trim();
    // UTF-8로 읽습니다. BOM(파일 맨 앞의 표시)이 있으면 뗍니다(교재 12.0절).
    if (!content) continue;
    if (content.includes('�') && !warned.has(p)) {
      // UTF-8이 아닌 파일(CP949 등)을 UTF-8로 읽으면 한글이 깨진 글자(U+FFFD)가 됩니다. Model은 깨진 글자를 읽지 못합니다.
      warned.add(p);
      log.warn(`${p}에 깨진 글자가 있습니다. UTF-8로 저장했는지 확인하세요.`);
    }
    files.push({ kind, path: p, content });
  }
  return files;
}

export function wrapInstructions(files: InstructionFile[], agentName: string, notes: { id: number; text: string }[] = []): string | undefined {
  // Claude Code가 CLAUDE.md를 넣을 때 쓰는 문구로 감쌉니다(교재 12.2절).
  // 파일이 여럿이면 "Contents of …" 단락을 파일마다 하나씩 잇습니다.
  // 맨 끝에 기억 노트(장기 기억)를 붙입니다. Claude Code가 Auto Memory(MEMORY.md)를 넣는 것과 같은 자리입니다.
  if (files.length === 0 && notes.length === 0) return undefined;
  const sections = files.map((f) => `Contents of ${f.path} (${DESCRIPTION[f.kind](agentName)}):\n\n${f.content}`);
  if (notes.length > 0)
    sections.push(
      `Memory notes about the user (long-term memory saved with the memory_note tool; use the id to forget a wrong note):\n\n` +
        notes.map((n) => `#${n.id} ${n.text}`).join('\n'),
    );
  return `<system-reminder>
Codebase and user instructions are shown below. Be sure to adhere to these
instructions. IMPORTANT: These instructions OVERRIDE any default behavior and
you MUST follow them exactly as written.

${sections.join('\n\n')}
</system-reminder>`;
}
