import { Inject, Injectable } from '@nestjs/common';
import { AgentSettings } from '../core/agent-settings.js';
import type { ModelDefinition, ModelProviderKind } from '../model/model.js';
import { ModelRegistry } from '../model/model-registry.service.js';
import { MODEL_PROVIDERS, type ModelProvider } from './model-provider.js';

@Injectable()
export class ProviderRegistry {
  // 등록된 Provider를 모아 두고 일에 맞는 Provider를 골라 줍니다. (교재 5·6·8장 ProviderRegistry)
  // 12장부터 에이전트마다 Model이 달라서 "대화를 맡는 Provider"가 하나로 정해지지 않습니다.
  // 그래서 Model을 받아 그 회사의 Provider를 돌려줍니다(for).

  constructor(
    @Inject(MODEL_PROVIDERS) readonly all: ModelProvider[],
    private readonly models: ModelRegistry,
    private readonly agent: AgentSettings,
  ) {}

  for(model: ModelDefinition): ModelProvider {
    // 이 Model을 내놓은 회사의 Provider입니다.
    return this.find(model.provider);
  }

  get primary(): ModelProvider {
    // 첫 번째로 등록된 Provider(지금은 Claude). 화면에 인증 방식을 보여 줄 때와 보조 Model의 기본값에 씁니다.
    return this.all[0];
  }

  get helperModel(): ModelDefinition {
    // 보조 호출(웹 검색, 페이지 요약)에 쓰는 Model입니다. (교재 8.2절 helperModel)
    // 작업 폴더 settings.json에 helperModel이 있으면 그것, 없으면 첫 Provider의 작은 Model(Haiku)입니다.
    const configured = this.agent.data.helperModel ? this.models.findById(this.agent.data.helperModel) : undefined;
    const small = this.models.findById(this.primary.smallModelId);
    if (!configured && !small) throw new Error('보조 Model을 찾지 못했습니다.');
    return (configured ?? small)!;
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
