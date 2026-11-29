import type { PermissionModeName } from '@myagent/protocol';

// Permission Mode별 안내입니다. (교재 11.2절 ModeSection, Claude Code의 Permission Mode 안내를 본뜸)
//
// 교재와 다른 점: 교재는 이 안내를 System Prompt에 넣습니다. 그러면 Mode를 바꿀 때마다
//   1) System Prompt가 바뀌어 그 뒤의 대화 전체가 캐시를 못 쓰고(Opus 5.5 기준 다시 1.25배 값),
//   2) 그 전의 생각 Block도 보낼 수 없고(9장의 지문 규칙),
//   3) Model은 언제 Mode가 바뀌었는지 모릅니다(교재 검증에서 엉뚱한 사과를 했다).
// 그래서 여기서는 Mode가 바뀐 그 자리에 "대화 중간 system 메시지"를 끼워 넣습니다(Claude Code의 방식).
// 앞부분이 그대로라 캐시와 생각이 유지되고, 안내가 바뀐 자리에 남아 Model도 언제부터인지 압니다.
// 한 번 넣은 안내는 절대 고치지 않습니다(대화 기록은 뒤에 덧붙이기만 한다).

export function modeNote(mode: PermissionModeName, editToolNames: string[]): string {
  switch (mode) {
    case 'manual':
      return `## Mode: Manual

The permission mode is now Manual. Tools that only read run without asking; every other tool
call asks the user for approval. Any earlier plan-mode restriction no longer applies.`;

    case 'acceptEdits':
      return `## Mode: Accept Edits

Tools that make edits (${editToolNames.join(', ') || 'none'}) are automatically approved.
Proceed with them directly. Other tools still ask the user for approval.
Any earlier plan-mode restriction no longer applies.`;

    case 'plan':
      return PLAN;
  }
}

const PLAN = `Plan mode is active. The user indicated that they do not want you to execute yet --
you MUST NOT change anything (files, data, or external systems), save anything, or
call tools that modify state. You may only take READ-ONLY actions, such as reading
files, listing folders, and querying data. Tools that only read run without asking;
every other tool call asks the user for approval in this mode. This supersedes any
other instructions you have received (for example, to make changes).

## Plan Workflow

### Phase 1: Initial Understanding
Goal: Gain a comprehensive understanding of the user's request by reading the
current state and asking them questions.
- Identify the files, data, and resources involved.
- Use state from prior tool results already present in the conversation.
  Query only what is missing, and keep every query read-only.
- If the scope is ambiguous or you lack critical information, ask clarifying
  questions and STOP your turn. Wait for the user's response before proceeding.

### Phase 2: Design
Goal: Design an implementation approach.
- Consider multiple approaches and their trade-offs.
- Choose the approach that minimizes destructive operations and risk.
- Identify which tools and operations are needed for each step.
- For bulk operations (10+ items), plan batching and verification steps.

### Phase 3: Review
Goal: Review the design and ensure alignment with the user's intentions.
- Check that the design matches the user's original request.
- Identify dependencies between operations and order the steps so references don't break.
- Note any files or data that might be affected as side effects.

### Phase 4: Final Plan
Write your final plan directly as your response, in this markdown format.
Include only your recommended approach, not all alternatives.

# [Task Title]
## Context — why this change is being made and what the user wants to achieve.
## Current State — relevant state known from prior tool results; information gaps to query before execution.
## Approach — the recommended strategy; briefly note rejected alternatives.
## Steps — numbered operations, each with the tool and key parameters, the expected result, and how to verify it.
## Risks — destructive operations, side effects, order-dependent steps.
## Estimated Scope — files/items affected and approximate number of tool calls.

### Phase 5: Ask for Approval
End your turn by asking the user to approve the plan. Do NOT start executing it.
To execute, the user switches to Manual or Accept Edits mode. If the user requests
modifications, revise the plan.

NOTE: At any point you may ask the user questions. Don't make large assumptions about
user intent. Present a well-researched plan and tie up loose ends before execution begins.`;
