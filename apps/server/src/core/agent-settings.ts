import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { AgentPaths } from './agent-paths.js';

// 작업 폴더의 설정 파일({작업 폴더}/.myagent/settings.json)입니다. (교재 8.2절 AgentSettings)
// 이 파일만 바꾸면 같은 서버 코드로 다른 분야의 비서를 만들 수 있습니다. 노이·시안도 여기서 시작합니다.

const SettingsSchema = z.object({
  agent: z
    .object({
      name: z.string().default('MyAgent'), //  화면 제목과 System Prompt에 쓰인다
      role: z.string().default('an AI assistant that helps users with tasks in their workspace'),
      // "You are {name}, {role}." 문장의 뒷부분. System Prompt가 영어라 영어로 적는다
    })
    .prefault({}),
  ports: z.object({ agent: z.number().int().default(55558) }).prefault({}),
  helperModel: z.string().optional(),
  // 보조 호출(웹 검색, 페이지 요약)에 쓸 Model ID. 적지 않으면 대화를 맡은 회사의 작은 Model
});

export type AgentSettingsData = z.infer<typeof SettingsSchema>;

export class AgentSettings {
  // Nest DI로 넣어 주는 설정 객체입니다. 서버 시작 때 한 번 읽습니다(main.ts).

  constructor(readonly data: AgentSettingsData) {}

  static load(): AgentSettings {
    const file = path.join(AgentPaths.configDir, 'settings.json');
    if (!fs.existsSync(file)) return new AgentSettings(SettingsSchema.parse({}));

    // 사람이 고치는 파일이라 // 주석과 끝의 쉼표를 허락합니다(교재의 ReadCommentHandling, AllowTrailingCommas).
    const text = fs
      .readFileSync(file, 'utf8')
      .replace(/^﻿/, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/,(\s*[}\]])/g, '$1');

    const parsed = SettingsSchema.safeParse(JSON.parse(text));
    if (!parsed.success) throw new Error(`settings.json 형식 오류: ${parsed.error.message}`);
    return new AgentSettings(parsed.data);
  }
}
