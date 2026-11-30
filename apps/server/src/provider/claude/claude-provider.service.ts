import Anthropic from '@anthropic-ai/sdk';
import { Injectable } from '@nestjs/common';
import { AuthConfig } from '../../auth/auth-config.service.js';
import type { ChatEvent } from '../../chat/chat-event.js';
import type { ModelProvider, ModelRequest, ModelTurn, WebSearchRequest, WebSearchResult } from '../model-provider.js';
import { buildParams } from './claude-request.js';
import { ClaudeStreamReader } from './claude-stream-reader.js';

@Injectable()
export class ClaudeProvider implements ModelProvider {
  // Claude(Anthropic Messages API)를 부릅니다. (교재 3.6·5장 ClaudeProvider)

  readonly kind = 'claude' as const;
  readonly smallModelId = 'claude-haiku-5-5';
  readonly keyName = 'claude_api_key';

  private client?: Anthropic;
  private clientKey?: string;

  constructor(private readonly auth: AuthConfig) {}

  get usesApiKey(): boolean {
    // AuthConfig.json에 진짜 API Key가 있으면 그 키를, 없으면 `ant auth login` 로그인 정보를 씁니다.
    return this.auth.getKey(this.keyName)?.startsWith('sk-ant-api') ?? false;
  }

  checkReady(): string | null {
    return null; // 키가 없어도 ant 로그인으로 부를 수 있다. 로그인도 없으면 첫 호출에서 인증 오류가 난다
  }

  async *stream(request: ModelRequest, turn: ModelTurn, signal?: AbortSignal): AsyncGenerator<ChatEvent> {
    const reader = new ClaudeStreamReader();
    const stream = this.getClient().beta.messages.stream(buildParams(request), { signal });

    for await (const event of stream) {
      const evt = reader.process(event);
      if (evt) yield evt;
    }

    turn.result = reader.complete();
  }

  async complete(request: ModelRequest, signal?: AbortSignal): Promise<string> {
    // Streaming으로 받되 글만 모아 돌려줍니다(큰 max_tokens에서 HTTP 시간 제한을 피하려고 Streaming을 씁니다).
    const stream = this.getClient().beta.messages.stream(buildParams(request), { signal });
    const message = await stream.finalMessage();
    const u = message.usage;
    request.onUsage?.({
      inputTokens: u.input_tokens,
      cacheReadTokens: u.cache_read_input_tokens ?? 0,
      cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      outputTokens: u.output_tokens,
    });
    return message.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  }

  async countInputTokens(request: ModelRequest, signal?: AbortSignal): Promise<number> {
    // 같은 요청의 입력 Token을 셉니다. 메시지를 만드는 요청과 같은 칸(Model, system, tools, messages)을 씁니다.
    // 답을 만들지 않으므로 max_tokens, 생각, Effort, 캐시 칸은 보내지 않습니다.
    const p = buildParams(request);
    const result = await this.getClient().beta.messages.countTokens(
      { model: p.model, system: p.system, tools: p.tools, messages: p.messages },
      { signal },
    );
    return result.input_tokens;
  }

  async searchWeb(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult[]> {
    // Claude의 웹 검색 서버 Tool을 붙여 보조 Model을 한 번 부르고, 응답에서 검색 결과만 꺼냅니다.
    const response = await this.getClient().messages.create(
      {
        model: request.model.id,
        max_tokens: 2048,
        system: request.systemPrompt,
        messages: [{ role: 'user', content: request.prompt }],
        tools: [
          {
            type: 'web_search_20250305',
            name: 'web_search',
            max_uses: request.maxUses,
            ...(request.allowedDomains ? { allowed_domains: request.allowedDomains } : {}),
            ...(request.blockedDomains ? { blocked_domains: request.blockedDomains } : {}),
          },
        ],
      },
      { signal },
    );

    const results: WebSearchResult[] = [];
    for (const block of response.content) {
      if (block.type !== 'web_search_tool_result') continue;
      if (Array.isArray(block.content)) {
        for (const r of block.content) results.push({ title: r.title, url: r.url, page_age: r.page_age ?? null });
      } else {
        results.push({ title: `Search error: ${block.content.error_code}`, url: '' });
      }
    }
    return results;
  }

  // 대화 말고 다른 API(Files API, Agent Skills 등)를 쓰는 Tool이 같은 인증으로 부를 때(office Tool)
  get anthropic(): Anthropic {
    return this.getClient();
  }

  private getClient(): Anthropic {
    const key = this.usesApiKey ? this.auth.getKey(this.keyName) : undefined;
    if (!this.client || this.clientKey !== key) {
      this.client = key ? new Anthropic({ apiKey: key }) : new Anthropic();
      // 인자 없이 만들면 SDK가 ANTHROPIC_API_KEY → ant 로그인 순서로 인증 정보를 찾는다
      this.clientKey = key;
    }
    return this.client;
  }
}
