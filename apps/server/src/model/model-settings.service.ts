import { Logger } from '@nestjs/common';
import fs from 'node:fs';
import path from 'node:path';
import type { EffortName } from '@myagent/protocol';
import { AgentPaths } from '../core/agent-paths.js';
import { EFFORT_ORDER, effortRank, type ModelDefinition } from './model.js';
import { ModelRegistry } from './model-registry.service.js';

export class ModelSettings {
  // 지금 고른 Model, 생각 켜기, Effort Level을 들고 있습니다. (교재 6.6·6.8절 ModelSettings)
  // 12장부터 에이전트마다 하나씩 있습니다(노이는 Sonnet, 시안은 Opus처럼 따로 고른다). AgentHub가 만듭니다.
  // 값을 바꾸면 다음 호출부터 쓰이고, ~/.myagent/ModelSettings.{에이전트 id}.json에 저장됩니다.

  private readonly configPath: string;
  private readonly log = new Logger(ModelSettings.name);
  private readonly listeners = new Set<() => void>();

  private currentModel: ModelDefinition;
  private thinkingEnabled = true;
  private currentEffort: EffortName;

  constructor(
    private readonly registry: ModelRegistry,
    agentId: string,
    initialModel: ModelDefinition, // 저장된 선택이 없을 때 쓸 Model (settings.json의 agents[].model)
  ) {
    this.configPath = path.join(AgentPaths.userConfigDir, `ModelSettings.${agentId}.json`);
    this.currentModel = initialModel;
    this.currentEffort = initialModel.defaultEffort;
    this.load();
  }

  get current(): ModelDefinition {
    return this.currentModel;
  }

  onChanged(listener: () => void): () => void {
    // 설정이 바뀌면 부를 함수를 등록합니다. (교재의 event Action OnChanged)
    // 화면 부품 대신 네트워크 방송(RealtimeServer)이 구독해서, 바뀐 설정을 모든 기기에 보냅니다.
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  select(model: ModelDefinition): void {
    this.currentModel = model;
    this.currentEffort = this.fit(this.currentEffort);
    this.changed();
  }

  get isThinkingEnabled(): boolean {
    return this.currentModel.thinking === 'alwaysOn' || this.thinkingEnabled;
  }

  setThinking(enabled: boolean): void {
    this.thinkingEnabled = enabled;
    this.currentEffort = this.fit(this.currentEffort);
    this.changed();
  }

  get effort(): EffortName {
    return this.currentEffort;
  }

  setEffort(level: EffortName): void {
    // 쓸 수 없는 단계를 보내도 쓸 수 있는 단계로 맞춥니다(서버 권위).
    this.currentEffort = this.fit(level);
    this.changed();
  }

  canUse(level: EffortName): boolean {
    if (!this.currentModel.efforts.includes(level)) return false;
    const max = this.currentModel.maxEffortWithoutThinking;
    if (!this.isThinkingEnabled && max && effortRank(level) > effortRank(max)) return false;
    return true;
  }

  get usableEfforts(): EffortName[] {
    return EFFORT_ORDER.filter((e) => this.canUse(e));
  }

  private fit(level: EffortName): EffortName {
    // 생각을 꺼서 막혔으면 끈 채로 쓸 수 있는 가장 높은 단계로, Model이 받지 않는 단계면 기본값으로.
    if (this.canUse(level)) return level;
    const max = this.currentModel.maxEffortWithoutThinking;
    if (this.currentModel.efforts.includes(level) && max) return max;
    return this.currentModel.defaultEffort;
  }

  private changed(): void {
    this.save();
    for (const l of this.listeners) l();
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
    const json = { model: this.currentModel.id, thinking_enabled: this.thinkingEnabled, effort: this.currentEffort };
    fs.writeFileSync(this.configPath, JSON.stringify(json, null, 2));
  }

  private load(): void {
    if (!fs.existsSync(this.configPath)) return;
    try {
      const json = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as Record<string, unknown>;
      const found = typeof json.model === 'string' ? this.registry.findById(json.model) : undefined;
      if (found) this.currentModel = found;
      if (typeof json.thinking_enabled === 'boolean') this.thinkingEnabled = json.thinking_enabled;
      if (typeof json.effort === 'string' && (EFFORT_ORDER as string[]).includes(json.effort))
        this.currentEffort = json.effort as EffortName;
      this.currentEffort = this.fit(this.currentEffort);
    } catch (e) {
      this.log.warn(`ModelSettings.json을 읽지 못했습니다: ${String(e)}`);
    }
  }
}
