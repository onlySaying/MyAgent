import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import TurndownService from 'turndown';
import { z } from 'zod';
import type { AgentSession } from '../../agent/agent-session.service.js';
import { MessageSpan } from '../../conversation/conversation.js';
import { ProviderRegistry } from '../../provider/provider-registry.service.js';
import { AgentTool, ToolResult } from '../agent-tool.js';
import { REDIS, type RedisClient } from '../../realtime/redis-client.js';

const Input = z.object({
  url: z.string().describe('The URL to fetch content from'),
  prompt: z.string().describe('Instructions describing what information to extract or summarize from the fetched page'),
});

const MAX_URL_LENGTH = 2_000;
const MAX_RESPONSE_CHARS = 10 * 1024 * 1024;
const MAX_CONTENT_CHARS = 100_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_REDIRECTS = 5;
const SUMMARY_MAX_TOKENS = 4096;

const TRUSTED_DOMAINS = new Set([
  // 이 도메인은 짧으면 원문 그대로, 길면 저작권 제한이 느슨한 요약 지침으로 넘깁니다.
  'dev.epicgames.com', 'docs.unrealengine.com', 'learn.microsoft.com', 'developer.mozilla.org',
  'docs.github.com', 'docs.python.org', 'docs.docker.com', 'docs.aws.amazon.com', 'cloud.google.com',
  'docs.unity3d.com', 'docs.godotengine.org', 'kubernetes.io', 'react.dev', 'vuejs.org', 'nextjs.org',
  'tailwindcss.com', 'typescriptlang.org', 'www.typescriptlang.org', 'nodejs.org', 'docs.nestjs.com',
  'rust-lang.org', 'go.dev', 'dotnet.microsoft.com', 'kotlinlang.org', 'pytorch.org',
]);

@Injectable()
export class WebFetchTool extends AgentTool<typeof Input> {
  // 웹 페이지를 가져와 Markdown으로 바꾸고, 보조 Model(Haiku)이 질문에 맞게 요약해 돌려줍니다. (교재 5.7·5.8절 WebFetch)
  // 페이지 전체(수만 자)를 메인 Model에 넘기지 않고 요약만 넘겨서 Token을 크게 아낍니다.

  readonly name = 'web_fetch';
  readonly description = `Fetches content from a specified URL and processes it using an AI model.
- Takes a URL and a prompt as input. Fetches the URL, converts HTML to markdown,
  and processes the content with the prompt using a small, fast model.

Usage notes:
  - The URL must be a fully-formed valid URL. HTTP URLs are upgraded to HTTPS.
  - Local and private network addresses are not allowed.
  - When a URL redirects to a different host, the tool returns the new URL instead of its content.
    Call the tool again with that URL if you still need it.
  - The prompt should describe what information you want to extract from the page.
  - Read-only. Results may be summarized if the content is very large.
  - Repeated fetches of the same URL within 15 minutes are served from a cache.`;
  readonly inputSchema = Input;

  private readonly cache = new Map<string, { content: string; expiresAt: number }>();
  // Redis가 없을 때(Teammate 프로세스 등)만 쓰는 메모리 캐시.
  // 실시간 동기화 E단계: Redis가 있으면 webcache:{URL의 SHA-256} EX 900에 둔다. 서버를 다시 켜도, 노드가 여럿이어도 같은 캐시를 쓴다
  private readonly turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' });

  constructor(
    private readonly providers: ProviderRegistry,
    @Inject(REDIS) private readonly redis: RedisClient | null,
  ) {
    super();
    this.turndown.remove(['script', 'style', 'noscript', 'iframe']);
  }

  protected async run(args: z.infer<typeof Input>, _session: AgentSession, signal?: AbortSignal): Promise<ToolResult> {
    const problem = this.providers.helperProvider.checkReady();
    if (problem) return ToolResult.error(problem);

    const url = validateUrl(args.url);
    if ('error' in url) return ToolResult.error(url.error);

    let content = await this.getCached(url.href);
    if (content === undefined) {
      try {
        content = await this.fetchAsMarkdown(new URL(url.href), signal);
      } catch (e) {
        return ToolResult.error(e instanceof Error ? e.message : String(e));
      }
      this.setCached(url.href, content);
    }

    return this.applyWithHelper(content, args.prompt, url.href, signal);
  }

  private async fetchAsMarkdown(target: URL, signal?: AbortSignal): Promise<string> {
    // 리다이렉트를 직접 따라가며 매 단계 주소를 검사합니다(내부망 주소로 빠지는 것을 막기 위해).
    let current = target;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const blocked = await checkPublicHost(current.hostname);
      if (blocked) throw new Error(blocked);

      const res = await fetch(current, { redirect: 'manual', signal: signal ?? AbortSignal.timeout(30_000) });

      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        const next = new URL(res.headers.get('location')!, current);
        if (next.hostname.toLowerCase() !== target.hostname.toLowerCase())
          throw new Error(`The URL redirected to a different host: ${next.href}. Call web_fetch again with this URL if you still need it.`);
        current = next;
        continue;
      }

      if (!res.ok) throw new Error(`HTTP request failed: ${res.status} ${res.statusText}`);

      const type = res.headers.get('content-type') ?? '';
      const isText = !type || type.startsWith('text/') || type.includes('json') || type.includes('xml');
      if (!isText) throw new Error(`Non-text content type: ${type}`);

      const raw = (await res.text()).slice(0, MAX_RESPONSE_CHARS);
      return type.includes('html') ? this.turndown.turndown(raw) : raw;
    }

    throw new Error('Too many redirects.');
  }

  private async applyWithHelper(content: string, prompt: string, url: string, signal?: AbortSignal): Promise<ToolResult> {
    const trusted = TRUSTED_DOMAINS.has(new URL(url).hostname);
    const truncated = content.length > MAX_CONTENT_CHARS;
    if (truncated) content = content.slice(0, MAX_CONTENT_CHARS) + '\n\n[Content truncated due to length...]';

    if (trusted && !truncated) return ToolResult.success(`Web page content:\n---\n${content}\n---`);

    const guidance = trusted
      ? 'Provide a concise response based on the content above. Include relevant details, code examples, and documentation excerpts as needed.'
      : `Provide a concise response based only on the content above. In your response:
 - Enforce a strict 125-character maximum for quotes from any source document.
 - Use quotation marks for exact language from articles; any language outside of the quotation should never be word-for-word the same.
 - Never produce or reproduce exact song lyrics.`;

    try {
      const text = await this.providers.helperProvider.complete(
        {
          model: this.providers.helperModel,
          maxTokens: SUMMARY_MAX_TOKENS,
          messages: [new MessageSpan({ text: `Web page content:\n---\n${content}\n---\n\n${prompt}\n\n${guidance}` })],
          tools: [],
          thinking: false, // 요약에는 생각이 필요 없다. Token을 아낀다
        },
        signal,
      );
      return ToolResult.success(text);
    } catch (e) {
      return ToolResult.error(`AI summarization failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private cacheKey(url: string): string {
    return `webcache:${createHash('sha256').update(url).digest('hex')}`; // URL은 길 수 있어서 해시로
  }

  private async getCached(url: string): Promise<string | undefined> {
    if (this.redis) {
      const hit = await this.redis.get(this.cacheKey(url)).catch(() => null);
      if (hit !== null) return hit;
    }
    const e = this.cache.get(url);
    return e && e.expiresAt > Date.now() ? e.content : undefined;
  }

  private setCached(url: string, content: string): void {
    if (this.redis) {
      void this.redis.set(this.cacheKey(url), content, { expiration: { type: 'EX', value: CACHE_TTL_MS / 1000 } }).catch(() => undefined);
      return; // 만료는 Redis가 한다
    }
    const now = Date.now();
    for (const [k, v] of this.cache) if (v.expiresAt <= now) this.cache.delete(k);
    this.cache.set(url, { content, expiresAt: now + CACHE_TTL_MS });
  }
}

export function validateUrl(raw: string): { href: string } | { error: string } {
  if (!raw?.trim()) return { error: 'URL is empty.' };
  if (raw.length > MAX_URL_LENGTH) return { error: `URL is too long (max ${MAX_URL_LENGTH} characters).` };

  const upgraded = /^http:\/\//i.test(raw) ? 'https://' + raw.slice(7) : raw;
  let u: URL;
  try {
    u = new URL(upgraded);
  } catch {
    return { error: `Invalid URL: ${raw}` };
  }
  if (u.protocol !== 'https:') return { error: 'Only HTTPS URLs are supported.' };
  if (u.username || u.password) return { error: 'URLs with credentials are not supported.' };
  return { href: u.href };
}

async function checkPublicHost(host: string): Promise<string | null> {
  // 호스트가 인터넷의 공개 주소인지 확인합니다. 하나라도 내부 주소면 거절합니다.
  let addresses: string[];
  try {
    addresses = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((a) => a.address);
  } catch {
    return `Could not resolve host: ${host}`;
  }
  for (const a of addresses) if (!isPublicAddress(a)) return `Blocked: ${host} points to a local or private network address (${a}).`;
  return null;
}

export function isPublicAddress(address: string): boolean {
  // 막는 주소: 내 PC, 사설망, 링크 로컬(클라우드 메타데이터 169.254.169.254 포함), 공유 주소, 멀티캐스트·예약 주소
  let a = address.toLowerCase();
  if (a.startsWith('::ffff:')) a = a.slice(7); // IPv6 안에 담긴 IPv4

  if (net.isIPv4(a)) {
    const [b0, b1] = a.split('.').map(Number);
    return !(
      b0 === 0 || b0 === 10 || b0 === 127 ||
      (b0 === 100 && b1 >= 64 && b1 <= 127) ||
      (b0 === 169 && b1 === 254) ||
      (b0 === 172 && b1 >= 16 && b1 <= 31) ||
      (b0 === 192 && b1 === 168) ||
      b0 >= 224
    );
  }

  return !(a === '::1' || a === '::' || a.startsWith('fe8') || a.startsWith('fe9') || a.startsWith('fea') ||
    a.startsWith('feb') || a.startsWith('fc') || a.startsWith('fd') || a.startsWith('ff'));
}
