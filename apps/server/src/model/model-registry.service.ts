import { Injectable } from '@nestjs/common';
import type { ModelDefinition } from './model.js';
import { ALL_MODELS } from './models.js';

@Injectable()
export class ModelRegistry {
  // Model 목록을 관리합니다. (교재 6.6절 ModelRegistry)
  // @Injectable()은 C#의 AddSingleton과 같습니다. Nest는 기본으로 하나만 만들어 함께 씁니다.

  get currentModels(): readonly ModelDefinition[] {
    return ALL_MODELS;
  }

  findById(id: string): ModelDefinition | undefined {
    return ALL_MODELS.find((m) => m.id === id);
  }
}
