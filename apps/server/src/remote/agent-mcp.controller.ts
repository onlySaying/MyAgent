import { Controller, Delete, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { PermissionModeName } from '@myagent/protocol';
import { PERMISSION_MODES } from '@myagent/protocol';
import { AgentHub } from '../agent/agent-hub.service.js';
import { AgentRunner } from '../agent/agent-runner.service.js';
import { McpConnector } from '../mcp/mcp-connector.service.js';
import { AgentTeam } from '../team/agent-team.service.js';
import { TokenTracker } from '../token/token-tracker.service.js';
import { RemoteTaskStore, type RemoteTask } from './remote-task-store.service.js';

// MyAgent를 MCP Server로 내놓습니다. (교재 19장 AgentMcpServer, McpEndpoint)
//
// 9장에서 MyAgent는 MCP Server를 부르는 쪽(클라이언트)이었습니다. 여기서는 반대로 불리는 쪽(서버)입니다.
// Claude Code 같은 범용 에이전트가 "그 일은 MyAgent에게 맡긴다"는 식으로 노이·시안을 빌려 씁니다.
// 맡긴 일은 대화방과 같은 Session에서 돌아서, 화면 앞의 사람은 무엇을 시켰는지 보고 허락 질문에 직접 답할 수도 있습니다.
//
// MCP의 HTTP 방식(Streamable HTTP) 중 명세가 허락하는 가장 작은 모양만 구현합니다(교재 19.2절).
//   POST JSON-RPC 요청 → 200, JSON 응답 하나       POST 알림(id 없음) → 202
//   POST 배열 → 400                               GET·DELETE → 405 (SSE Stream, MCP Session을 쓰지 않음)
//   Origin 헤더가 있음 → 403 (브라우저가 몰래 부르지 못하게)   모르는 MCP-Protocol-Version → 400
// 서버는 127.0.0.1에서만 열리므로(main.ts) 다른 컴퓨터에서는 닿지 않습니다. Tool 실행은 여전히 Permission System을 거칩니다.

const SUPPORTED_VERSIONS = ['2026-07-28', '2025-11-25', '2025-06-18'];

interface RpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run: (args: Record<string, unknown>, caller: string) => Promise<unknown>;
}

type Res = { status: (n: number) => Res; json: (b: unknown) => void; end: () => void; setHeader: (k: string, v: string) => void };
type Req = { headers: Record<string, string | undefined>; body: unknown; query: Record<string, string | undefined> };

@Controller('mcp')
export class AgentMcpController {
  private readonly tools: Tool[];

  constructor(
    private readonly runner: AgentRunner,
    private readonly tasks: RemoteTaskStore,
    private readonly agents: AgentHub,
    private readonly mcp: McpConnector,
    private readonly team: AgentTeam,
    private readonly tracker: TokenTracker,
  ) {
    this.tools = this.defineTools();
  }

  @Get()
  @HttpCode(405)
  get() {
    return { error: 'This server does not offer an SSE stream.' };
  }

  @Delete()
  @HttpCode(405)
  remove() {
    return { error: 'This server does not use MCP sessions.' };
  }

  @Post()
  async post(@Req() req: Req, @Res() res: Res): Promise<void> {
    if (req.headers.origin) return void res.status(403).json({ error: 'Browser requests are not allowed.' });
    if (!(req.headers['content-type'] ?? '').includes('application/json')) return void res.status(415).json({ error: 'Content-Type must be application/json.' });
    const version = req.headers['mcp-protocol-version'];
    if (version && !SUPPORTED_VERSIONS.includes(version)) return void res.status(400).json({ error: `Unsupported MCP-Protocol-Version: ${version}` });
    if (Array.isArray(req.body)) return void res.status(400).json({ error: 'Send one JSON-RPC message per request.' });

    const msg = (req.body ?? {}) as RpcRequest;
    if (msg.id === undefined || msg.id === null) return void res.status(202).end(); // 알림(notifications/initialized 등)
    const caller = callerName(req);
    const reply = (body: Record<string, unknown>) => res.status(200).json({ jsonrpc: '2.0', id: msg.id, ...body });

    try {
      switch (msg.method) {
        case 'initialize': {
          const asked = String(msg.params?.protocolVersion ?? '');
          return void reply({
            result: {
              protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
              capabilities: { tools: { listChanged: false } },
              serverInfo: { name: 'myagent', version: '1.0.0' },
              instructions:
                'MyAgent is a two-character assistant (Noi and Sian) working in a game-design workspace. ' +
                'Give it work with start_task, then poll get_task_result. Tool calls inside MyAgent still need human approval unless the mode allows them.',
            },
          });
        }
        case 'ping':
          return void reply({ result: {} });
        case 'tools/list':
          return void reply({ result: { tools: this.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
        case 'tools/call': {
          const name = String(msg.params?.name ?? '');
          const tool = this.tools.find((t) => t.name === name);
          if (!tool) return void reply({ error: { code: -32602, message: `Unknown tool: ${name}` } });
          try {
            const out = await tool.run((msg.params?.arguments ?? {}) as Record<string, unknown>, caller);
            return void reply({ result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], isError: false } });
          } catch (e) {
            // Tool 안의 실패는 JSON-RPC 오류가 아니라 isError로 돌려준다(MCP 규칙). 부른 쪽 Model이 읽고 고칠 수 있게.
            return void reply({ result: { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true } });
          }
        }
        default:
          return void reply({ error: { code: -32601, message: `Method not found: ${msg.method}` } });
      }
    } catch (e) {
      return void reply({ error: { code: -32603, message: e instanceof Error ? e.message : String(e) } });
    }
  }

  // ── 내놓는 Tool 8개 (교재 19.3~19.5절) ──

  private defineTools(): Tool[] {
    const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({ type: 'object', properties, required });
    return [
      {
        name: 'start_task',
        description: `Give a task to MyAgent (two characters: Noi chats, Sian does file work in the workspace).
The task is queued and runs in the same session as the chat panel, so the human sees it there.
Returns a task_id immediately. Then call get_task_result with that task_id.
Write the prompt as you would to a colleague: goal, constraints, and what to report back.`,
        inputSchema: obj({ prompt: { type: 'string', description: 'What MyAgent should do' } }, ['prompt']),
        run: async (a, caller) => {
          const prompt = String(a.prompt ?? '').trim();
          if (!prompt) throw new Error("'prompt' is required.");
          const task = this.tasks.create(caller, prompt);
          this.runner.enqueue(prompt, [], { taskId: task.id, caller });
          return { task_id: task.id, status: 'queued' };
        },
      },
      {
        name: 'get_task_result',
        description: `Get the status and result of a task started with start_task.
Waits up to wait_seconds while the task is queued or running, then returns.
status is one of: queued, running, approval_required, completed, failed, cancelled.
When status is approval_required, 'approval' shows the tool call waiting for a human decision: ask the human, then call approve or deny.`,
        inputSchema: obj(
          {
            task_id: { type: 'string', description: 'task_id returned by start_task' },
            wait_seconds: { type: 'integer', description: 'Seconds to wait while the task is busy (0-30, default 15)' },
          },
          ['task_id'],
        ),
        run: async (a) => {
          const id = String(a.task_id ?? '');
          if (!this.tasks.get(id)) throw new Error(`Unknown task_id: ${id}`);
          const wait = Math.min(30, Math.max(0, Number(a.wait_seconds ?? 15))) * 1000;
          if (this.view(this.tasks.get(id)!).status === 'queued' || this.view(this.tasks.get(id)!).status === 'running') await this.tasks.wait(id, wait);
          return this.view(this.tasks.get(id)!);
        },
      },
      {
        name: 'get_status',
        description: 'Get MyAgent\'s current state: busy or not, queued messages, permission mode, each character\'s model and context usage, MCP servers, team, and any tool call waiting for approval.',
        inputSchema: obj(),
        run: async () => {
          const h = this.runner.history();
          return {
            busy: h.busy,
            queued: h.queued,
            mode: this.agents.permissionMode,
            agents: this.agents.all().map((x) => {
              const c = this.tracker.usage(x);
              return { id: x.id, name: x.profile.name, model: x.settings.current.id, context_percent: +((c.total / c.window) * 100).toFixed(1) };
            }),
            mcp_servers: this.mcp.statuses().map((s) => ({ name: s.name, state: s.state, tools: s.tools })),
            team: this.team.state() ?? null,
            approval: this.approval(),
          };
        },
      },
      {
        name: 'set_mode',
        description: 'Change the permission mode. manual: ask before every non-read tool. acceptEdits: file edits run without asking, other tools still ask. plan: read-only, the agent only makes a plan.',
        inputSchema: obj({ mode: { type: 'string', enum: [...PERMISSION_MODES] } }, ['mode']),
        run: async (a) => {
          const mode = String(a.mode) as PermissionModeName;
          if (!PERMISSION_MODES.includes(mode)) throw new Error(`mode must be one of: ${PERMISSION_MODES.join(', ')}`);
          this.agents.setPermissionMode(mode);
          this.runner.announce('info', `Permission Mode: ${mode} (외부 에이전트가 바꿈)`);
          return { mode };
        },
      },
      {
        name: 'clear',
        description: 'Clear the conversation (same as /clear in the chat panel). Noi and Sian forget everything said so far.',
        inputSchema: obj(),
        run: async (_a, caller) => this.runCommand('/clear', caller),
      },
      {
        name: 'compact',
        description: 'Summarize the conversation to free context (same as /compact). Optional instruction says what to keep in detail.',
        inputSchema: obj({ instruction: { type: 'string', description: 'What to keep in detail (optional)' } }),
        run: async (a, caller) => this.runCommand(`/compact ${String(a.instruction ?? '')}`.trim(), caller),
      },
      {
        name: 'approve',
        description: 'Approve the tool call that is waiting for a human decision (see get_task_result or get_status). Only call this after the human said yes. always=true also allows this tool for the rest of the session.',
        inputSchema: obj(
          { tool_use_id: { type: 'string' }, always: { type: 'boolean', description: 'Also allow this tool from now on' } },
          ['tool_use_id'],
        ),
        run: async (a) => this.decide(String(a.tool_use_id ?? ''), a.always === true ? 'alwaysAllow' : 'allow'),
      },
      {
        name: 'deny',
        description: 'Deny the tool call that is waiting for a human decision.',
        inputSchema: obj({ tool_use_id: { type: 'string' } }, ['tool_use_id']),
        run: async (a) => this.decide(String(a.tool_use_id ?? ''), 'deny'),
      },
    ];
  }

  private view(task: RemoteTask) {
    // 작업 상태. running인데 허락을 기다리는 질문이 있으면 approval_required로 보여 준다.
    const approval = task.status === 'running' ? this.approval() : undefined;
    return {
      task_id: task.id,
      status: approval ? 'approval_required' : task.status,
      ...(approval ? { approval } : {}),
      ...(task.result ? { result: task.result } : {}),
      ...(task.error ? { error: task.error } : {}),
    };
  }

  private approval() {
    const p = this.runner.history().pendingPermission;
    return p
      ? {
          tool_use_id: p.toolUseId, agent: p.agentId, tool: p.name, input: p.input,
          ...(p.risk ? { risk: { level: ['low', 'medium', 'high'][p.risk.level], matches_request: p.risk.matchesRequest, reason: p.risk.reason } } : {}),
          // 위험도 판정(교재 20.4절). 바깥 에이전트가 사람에게 물을 때 함께 보여 주라는 참고. 이것만 보고 승인하면 안 된다
        }
      : undefined;
  }

  private decide(toolUseId: string, decision: 'allow' | 'alwaysAllow' | 'deny') {
    const p = this.runner.history().pendingPermission;
    if (!p || p.toolUseId !== toolUseId) throw new Error('No tool call with that tool_use_id is waiting (it may have been answered in the chat panel already).');
    this.runner.decide(toolUseId, decision);
    return { tool_use_id: toolUseId, decision };
  }

  private async runCommand(text: string, caller: string) {
    // /clear, /compact를 대기열에 넣고 끝날 때까지(최대 2분) 기다린다. 대화 순서가 섞이지 않게 대기열을 거친다.
    const task = this.tasks.create(caller, text);
    this.runner.enqueue(text, [], { taskId: task.id, caller });
    const deadline = Date.now() + 120_000;
    while (['queued', 'running'].includes(this.tasks.get(task.id)!.status) && Date.now() < deadline) await this.tasks.wait(task.id, 5_000);
    return this.view(this.tasks.get(task.id)!);
  }
}

function callerName(req: Req): string {
  // 누가 불렀는지(교재 19.6절). 헤더 X-MyAgent-Caller 또는 /mcp?caller=ClaudeCode. 화면 말풍선에 [ClaudeCode]로 보인다.
  const raw = req.headers['x-myagent-caller'] ?? req.query.caller ?? 'MCP';
  return raw.replace(/[^A-Za-z0-9 _.-]/g, '').slice(0, 30) || 'MCP';
}
