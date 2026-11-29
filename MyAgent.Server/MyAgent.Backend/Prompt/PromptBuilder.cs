using System.Text;
using MyAgent.Backend.Agent;
using MyAgent.Backend.Model;
using MyAgent.Backend.Provider;
using MyAgent.Backend.Tool;

namespace MyAgent.Backend.Prompt;

public sealed class PromptBuilder(ToolRegistry ToolRegistry, ModelSettings ModelSettings)
{
	// System Prompt를 짓고, Model 호출 하나의 재료(ModelRequest)를 만듭니다.
	// 어느 회사의 요청 모양으로 바꿀지는 Provider가 정합니다.

	[Flags]
	public enum Section
	{
		// 빌더 체인의 각 섹션입니다. Token 측정 시 특정 섹션을 제외할 수 있습니다.

		None             = 0,
		Identity         = 1 << 0,
		Harness          = 1 << 1,
		DoingTasks       = 1 << 2,
		ActionsWithCare  = 1 << 3,
		Communication    = 1 << 4,
		ActWhenReady     = 1 << 5,
	}

	public ModelRequest Build(AgentSession Session) => new()
	{
		// ── 요청 재료 만들기 ──

		// Model 호출 하나의 재료를 만듭니다. 화면에서 고른 Model과 설정, System Prompt, Tool 정의, 대화 전체를 담습니다.

		Model = ModelSettings.Current,
		MaxTokens = ModelSettings.Current.MaxOutputTokens,
		SystemPrompt = BuildSystemPrompt(Session),
		Tools = ToolRegistry.GetDefinitions(),
		Messages = Session.Conversation.Spans,
		bThinking = ModelSettings.bThinkingEnabled,
		Effort = ModelSettings.Current.Efforts.Count > 0 ? ModelSettings.Effort : null
			// Effort Level이 없는 Model이면 보내지 않습니다.
	};

	public string BuildSystemPrompt(AgentSession? Session = null)
	{
		// ── System Prompt 구성 ──

		// 모든 섹션을 합친 System Prompt를 반환합니다.

		return BuildInternal(Section.None, Session);
	}

	private string BuildInternal(Section Skip, AgentSession? Session)
	{
		// 각 섹션 메서드를 호출하고 결과를 결합하여 Prompt 문자열을 생성합니다.

		StringBuilder Sb = new();

		if (!Skip.HasFlag(Section.Identity))
			Sb.AppendLine(Identity());

		if (!Skip.HasFlag(Section.Harness))
			Sb.AppendLine(Harness());

		if (!Skip.HasFlag(Section.DoingTasks))
			Sb.AppendLine(DoingTasks());

		if (!Skip.HasFlag(Section.ActionsWithCare))
			Sb.AppendLine(ActionsWithCare());

		if (!Skip.HasFlag(Section.Communication))
			Sb.AppendLine(Communication());

		if (!Skip.HasFlag(Section.ActWhenReady))
			Sb.AppendLine(ActWhenReady());

		return Sb.ToString();
	}

	private static string Identity() => """
		You are MyAgent, an AI assistant that helps users with tasks in their workspace.

		You are an interactive agent that helps users with tasks in their workspace.
		Use the instructions below and the tools available to you to assist the user.

		IMPORTANT: You must NEVER guess file names, paths, or values.
		Always check the current state first.
		""";
		// ── System Prompt ──

		// Agentic Assistant(Agentic Loop, Agentic Harness)의 역할과 핵심 규칙을 정의합니다.

	private static string Harness() => """
		# Harness
		- Text you output outside of tool use is displayed to the user as GitHub-flavored
		  markdown in the chat panel.
		- Tools run behind a user-selected permission mode; a denied call means the user
		  declined it — adjust, don't retry verbatim.
		- Tool results and user messages may include <system-reminder> tags. They contain
		  information from MyAgent itself and bear no direct relation to the specific
		  tool results or user messages in which they appear.
		- Tool results may be truncated. If output is cut off, use more specific
		  queries or pagination.
		- If a tool result starts with "ERROR:", analyze the cause and write a
		  corrected version. Do not retry the same call.
		""";
		// Agentic Harness(Agentic Loop, Agentic Assistant)가 어떻게 동작하는지 알려 줍니다.

	private static string DoingTasks() => """
		# Doing tasks
		1. Check the current state — always verify before making changes
		2. Plan the approach — for complex tasks, break into small steps
		3. Execute one step at a time — one logical operation per tool call
		4. Verify the result — confirm the operation succeeded
		5. Report back concisely

		- If your approach is blocked, consider alternative approaches or break the
		  problem down differently. Do not repeat the same failing call.
		- Don't add features, touch unrelated files or data, or introduce abstractions
		  beyond what the task requires. A one-shot operation doesn't need a helper.
		""";
		// 작업 수행 시 단계별 절차를 정의합니다.

	private static string ActionsWithCare() => """
		# Executing actions with care
		For actions that are hard to reverse, confirm with the user first unless they have
		explicitly told you to proceed without asking; approval in one context doesn't extend
		to the next. This includes deleting files or data, bulk changes (100+ items),
		overwriting existing work, and changing settings. Before deleting or
		overwriting, look at the target. Report outcomes faithfully: if an operation fails,
		say so with the error; if a step was skipped, say that; when something is done and
		verified, state it plainly without hedging.
		""";
		// 되돌리기 어려운 작업 앞에서 확인받고, 결과를 있는 그대로 보고하게 합니다.

	private static string Communication() => """
		# Text output (does not apply to tool calls)
		- Respond in the same language as the user.
		- Assume users can't see most tool calls or thinking — only your text output.
		- Before your first tool call, state in one sentence what you're about to do.
		  While working, give short updates when you find something, change direction,
		  or hit a blocker. Brief is good — silent is not.
		- Don't narrate your internal deliberation. State results and decisions directly.
		- End-of-turn summary: one or two sentences. What changed and what's next.
		- Match responses to the task: a simple question gets a direct answer, not
		  headers and sections.
		- Do not use emojis unless the user explicitly requests it.
		""";
		// 사용자에게 글로 알리는 방식을 정의합니다.

	private static string ActWhenReady() => """
		When you have enough information to act, act. Do not re-derive facts already
		established in the conversation, re-litigate a decision the user has already
		made, or narrate options you will not pursue. If you are weighing a choice,
		give a recommendation, not an exhaustive survey.
		""";
		// 판단에 필요한 정보가 모였으면 되묻거나 늘어놓지 말고 움직이게 합니다.
}
