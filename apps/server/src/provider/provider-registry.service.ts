import { Inject, Injectable } from '@nestjs/common';
import { AgentSettings } from '../core/agent-settings.js';
import type { ModelDefinition, ModelProviderKind } from '../model/model.js';
import { ModelRegistry } from '../model/model-registry.service.js';
import { ModelSettings } from '../model/model-settings.service.js';
import { MODEL_PROVIDERS, type ModelProvider } from './model-provider.js';

@Injectable()
export class ProviderRegistry {
  // 등록된 Provider를 모아 두고 일에 맞는 Provider를 골라 줍니다. (교재 5·6·8장 ProviderRegistry)

  constructor(
    @Inject(MODEL_PROVIDERS) readonly all: ModelProvider[],
    private readonly settings: ModelSettings,
    private readonly models: ModelRegistry,
    private readonly agent: AgentSettings,
  ) {}

  get main(): ModelProvider {
    // 대화를 맡는 Provider입니다. 화면에서 고른 Model의 회사입니다.
    return this.find(this.settings.current.provider);
  }

  get helperModel(): ModelDefinition {
    // 보조 호출(웹 검색, 페이지 요약)에 쓰는 Model입니다. (교재 8.2절 helperModel)
    // 작업 폴더 settings.json에 helperModel이 있으면 그것, 없으면 대화를 맡은 회사의 작은 Model(Haiku)입니다.
    const configured = this.agent.data.helperModel ? this.models.findById(this.agent.data.helperModel) : undefined;
    return configured ?? this.models.findById(this.main.smallModelId) ?? this.settings.current;
  }

  get helperProvider(): ModelProvider {
    // 보조 Model을 내놓은 회사의 Provider입니다. 20장에서 대화는 GPT, 보조는 Haiku처럼 섞을 수 있습니다.
    return this.find(this.helperModel.provider);
  }

  find(kind: ModelProviderKind): ModelProvider {
    const p = this.all.find((x) => x.kind === kind);
    if (!p) throw new Error(`No provider for ${kind}`);
    return p;
  }
}
