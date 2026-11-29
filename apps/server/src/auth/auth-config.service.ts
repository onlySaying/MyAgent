import { Injectable } from '@nestjs/common';
import fs from 'node:fs';
import path from 'node:path';
import { AgentPaths } from '../core/agent-paths.js';

@Injectable()
export class AuthConfig {
  // API Key 파일(~/.myagent/AuthConfig.json)을 읽고 씁니다. (교재 2장 AuthConfig)
  // 칸 하나에 회사 하나의 키가 들어갑니다(예: "claude_api_key", 20장의 "openai_api_key").
  // Claude는 키가 없으면 `ant auth login`으로 로그인한 정보를 씁니다(ClaudeProvider 참고).

  private readonly configPath = path.join(AgentPaths.userConfigDir, 'AuthConfig.json');
  private readonly keys = new Map<string, string>();

  constructor() {
    this.load();
  }

  getKey(name: string): string | undefined {
    return this.keys.get(name);
  }

  hasKey(name: string): boolean {
    return !!this.getKey(name)?.trim();
  }

  setKey(name: string, key: string): void {
    this.keys.set(name, key);
    fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
    fs.writeFileSync(this.configPath, JSON.stringify(Object.fromEntries(this.keys), null, 2));
  }

  private load(): void {
    if (!fs.existsSync(this.configPath)) return;
    try {
      const json = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as Record<string, unknown>;
      for (const [k, v] of Object.entries(json)) if (typeof v === 'string') this.keys.set(k, v);
    } catch {
      // 파일이 깨졌으면 키 없이 시작합니다.
    }
  }
}
