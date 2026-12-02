import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { AgentSession } from '../../agent/agent-session.service.js';
import { ProviderRegistry } from '../../provider/provider-registry.service.js';
import { AgentTool, ToolResult } from '../agent-tool.js';

const Input = z.object({
  query: z.string().describe('The search query to use'),
  allowed_domains: z.array(z.string()).optional().describe('Only include search results from these domains'),
  blocked_domains: z.array(z.string()).optional().describe('Never include search results from these domains'),
});

@Injectable()
export class WebSearchTool extends AgentTool<typeof Input> {
  // 웹 검색 Tool입니다. (교재 5.3·5.4절 WebSearch)
  // 보조 Model(Haiku)에게 Claude 서버의 검색 기능을 시키고, 제목·주소·날짜 목록만 받아 옵니다. 본문은 읽지 않습니다.

  readonly name = 'web_search';
  readonly kind = 'read' as const; // 검색은 아무것도 바꾸지 않는다 → 묻지 않고 실행(web_fetch는 검색에 나온 주소만 묻지 않고, 나머지는 계속 묻는다)
  readonly description = `Allows the assistant to search the web and use the results to inform responses.
- Provides up-to-date information for current events and recent data.
- Returns search results as a JSON array of titles, URLs, and page ages.
- Use this tool for accessing information beyond your knowledge cutoff.

CRITICAL REQUIREMENT - After answering, include a "Sources:" section listing the relevant URLs
as markdown hyperlinks: [Title](URL). Never skip it.

IMPORTANT - Use the current year in search queries for recent information.`;
  readonly inputSchema = Input;

  constructor(private readonly providers: ProviderRegistry) {
    super();
  }

  protected async run(args: z.infer<typeof Input>, session: AgentSession, signal?: AbortSignal): Promise<ToolResult> {
    const provider = this.providers.helperProvider;
    const problem = provider.checkReady();
    if (problem) return ToolResult.error(problem);

    const month = new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' });
    const results = await provider.searchWeb(
      {
        model: this.providers.helperModel,
        systemPrompt: `You are an assistant for performing a web search tool use. The current month is ${month}.`,
        prompt: `Perform a web search for the query: ${args.query}`,
        allowedDomains: args.allowed_domains,
        blockedDomains: args.blocked_domains,
        maxUses: 30,
      },
      signal,
    );

    session.rememberSearched(results.map((r) => r.url)); // 이 주소들은 web_fetch가 묻지 않고 열 수 있다

    return ToolResult.success(results.length === 0 ? 'No search results found.' : JSON.stringify(results));
  }
}
