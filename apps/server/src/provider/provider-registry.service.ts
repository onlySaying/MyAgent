import { Inject, Injectable } from '@nestjs/common';
import type { ModelDefinition, ModelProviderKind } from '../model/model.js';
import { ModelRegistry } from '../model/model-registry.service.js';
import { ModelSettings } from '../model/model-settings.service.js';
import { MODEL_PROVIDERS, type ModelProvider } from './model-provider.js';

@Injectable()
export class ProviderRegistry {
  // 등록된 Provider를 모아 두고 일에 맞는 Provider를 골라 줍니다. (교재 5·6장 ProviderRegistry)

  constructor(
    @Inject(MODEL_PROVIDERS) readonly all: ModelProvider[],
    private readonly settings: ModelSettings,
    private readonly models: ModelRegistry,
  ) {}

  get main(): ModelProvider {
    // 대화를 맡는 Provider입니다. 화면에서 고른 Model의 회사입니다.
    return this.find(this.settings.current.provider);
  }

  get helperProvider(): ModelProvider {
    // 보조 호출(웹 검색, 요약)을 맡는 Provider입니다. 기본은 대화를 맡은 회사입니다.
    return this.main;
  }

  get helperModel(): ModelDefinition {
    // 보조 호출에 쓰는 Model입니다. 그 회사의 작은 Model(Haiku)입니다.
    return this.models.findById(this.helperProvider.smallModelId) ?? this.settings.current;
  }

  find(kind: ModelProviderKind): ModelProvider {
    const p = this.all.find((x) => x.kind === kind);
    if (!p) throw new Error(`No provider for ${kind}`);
    return p;
  }
}
