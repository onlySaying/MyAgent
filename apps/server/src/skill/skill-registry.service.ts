import { Injectable, Logger } from '@nestjs/common';
import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { AgentPaths } from '../core/agent-paths.js';

// Skill: Agentic Harness에게 주는 노하우입니다. (교재 14장 SkillDefinition, SkillLoader, SkillRegistry)
//
//              Tool(MCP 포함)         Skill                         Instruction File(12장)
//   정체       능력(손발)             절차·지식(노하우)              프로젝트 규칙
//   Context    정의가 매번 들어간다    평소엔 이름·설명만, 부를 때 본문  매번 전부 들어간다
//
// 도서관의 카드 목록처럼, 평소에는 이름과 한 줄 설명만 System Prompt에 넣고(목록),
// Model이나 사용자가 부르면 그때 본문을 넣습니다(책을 꺼내 읽기). 이것을 Progressive Disclosure라고 합니다.
//
// Skill 하나는 폴더 하나입니다: {작업 폴더}/.myagent/skills/<이름>/SKILL.md
//   ---
//   name: review-items
//   description: 무엇을 하는지, 언제 쓰는지 (Model이 부를지 판단하는 근거)
//   user-invocable: false            ← 사용자는 못 부름(팝업에 없음). Model만
//   disable-model-invocation: true   ← Model은 못 부름(목록에도 없음). 사용자만 /이름으로
//   agents: [sian]                   ← (우리 확장) 이 에이전트만 Model 쪽으로 쓴다. 없으면 모두
//   ---
//   본문(마크다운 절차)

const FrontmatterSchema = z.object({
  // 모르는 키(예: Claude Code의 allowed-tools)는 무시합니다(교재의 IgnoreUnmatchedProperties).
  name: z.string().optional(),
  description: z.string().min(1, 'description이 있어야 합니다'),
  'disable-model-invocation': z.boolean().default(false),
  'user-invocable': z.boolean().default(true),
  agents: z.array(z.string()).optional(),
});

export interface SkillDefinition {
  name: string; //               슬래시 입력(/이름)과 skill Tool에서 쓴다
  description: string; //        System Prompt 목록에 들어간다
  modelInvocable: boolean; //    false면 Model은 못 부른다
  userInvocable: boolean; //     false면 사용자는 못 부른다
  agents?: string[]; //          Model 쪽으로 쓸 수 있는 에이전트 (없으면 모두)
  root: string; //               SKILL.md가 있는 폴더
  content: string; //            본문. 부를 때만 Model에게 간다
}

export function buildInstruction(skill: SkillDefinition, args?: string): string {
  // 본문을 Model에게 줄 지시로 감쌉니다. 사용자가 /이름 뒤에 쓴 인자가 있으면 ARGUMENTS로 덧붙입니다.
  const argsSection = args?.trim() ? `\n\nARGUMENTS: ${args.trim()}` : '';
  return `<system-reminder>
Skill '${skill.name}' has been invoked. Follow these instructions:

${skill.content}${argsSection}
</system-reminder>`;
}

@Injectable()
export class SkillRegistry {
  // 작업 폴더의 Skill 폴더에서 SKILL.md를 찾아 관리합니다.
  // 시작할 때 한 번 읽습니다. 새 Skill을 더하거나 SKILL.md를 고치면 서버를 다시 켭니다(교재와 같음).

  private readonly log = new Logger(SkillRegistry.name);
  private readonly skills = new Map<string, SkillDefinition>();

  constructor() {
    this.discover();
  }

  static get dir(): string {
    return path.join(AgentPaths.configDir, 'skills');
  }

  private discover(): void {
    const dir = SkillRegistry.dir;
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = path.join(dir, entry.name, 'SKILL.md');
      const result = load(file);
      if ('error' in result) {
        this.log.warn(`Skill을 건너뜁니다: ${file} (${result.error})`);
        continue;
      }
      this.skills.set(result.skill.name.toLowerCase(), result.skill);
    }
    this.log.log(`Skill ${this.skills.size}개: ${[...this.skills.values()].map((s) => s.name).join(', ')}`);
  }

  get(name: string): SkillDefinition | undefined {
    return this.skills.get(name.replace(/^\//, '').toLowerCase());
  }

  modelInvocable(agentId: string): SkillDefinition[] {
    // 이 에이전트가 skill Tool로 부를 수 있는 Skill. System Prompt 목록에 들어간다.
    return [...this.skills.values()]
      .filter((s) => s.modelInvocable && (!s.agents || s.agents.includes(agentId)))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  userInvocable(): SkillDefinition[] {
    // 사용자가 /이름으로 부를 수 있는 Skill. 입력창 팝업에 들어간다(14.5절).
    return [...this.skills.values()].filter((s) => s.userInvocable).sort((a, b) => a.name.localeCompare(b.name));
  }

  listingPrompt(agentId: string): string | undefined {
    // System Prompt 맨 끝에 넣을 Skill 목록(카드 목록). Claude Code의 Skill 목록 알림과 같은 모양입니다.
    const visible = this.modelInvocable(agentId);
    if (visible.length === 0) return undefined;
    return `<system-reminder>
The following skills are available for use with the skill tool:

${visible.map((s) => `- ${s.name}: ${s.description}`).join('\n')}
</system-reminder>`;
  }

  instructionFromSlash(input: string): string | undefined {
    // "/add-item Iron Axe Weapon 520" → Skill 지시. 사용자가 부를 수 있는 Skill이 아니면 undefined.
    const m = /^\/(\S+)\s*([\s\S]*)$/.exec(input.trim());
    if (!m) return undefined;
    const skill = this.get(m[1]);
    if (!skill || !skill.userInvocable) return undefined;
    return buildInstruction(skill, m[2]);
  }
}

function load(file: string): { skill: SkillDefinition } | { error: string } {
  // SKILL.md 하나를 읽습니다. 읽을 수 없으면 까닭을 돌려줍니다.
  if (!fs.existsSync(file)) return { error: 'SKILL.md가 없습니다.' };
  const raw = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\s*\n([\s\S]*?)---\s*\n?/.exec(raw);
  // 맨 위의 --- 와 --- 사이. ([\s\S]*?)는 "줄바꿈을 포함한 아무 글자나, 되도록 짧게"
  if (!m) return { error: '맨 위에 --- 로 감싼 Frontmatter가 없습니다.' };

  let yaml: unknown;
  try {
    yaml = parseYaml(m[1]);
  } catch (e) {
    return { error: `Frontmatter YAML 오류: ${e instanceof Error ? e.message : String(e)}` };
  }
  const parsed = FrontmatterSchema.safeParse(yaml ?? {});
  if (!parsed.success) return { error: parsed.error.issues.map((i) => i.message).join(', ') };

  const root = path.dirname(file);
  const f = parsed.data;
  return {
    skill: {
      name: f.name?.trim() || path.basename(root), // 이름이 없으면 Claude Code처럼 폴더 이름
      description: f.description.trim(),
      modelInvocable: !f['disable-model-invocation'],
      userInvocable: f['user-invocable'],
      agents: f.agents,
      root,
      content: raw.slice(m[0].length).trim(),
    },
  };
}
