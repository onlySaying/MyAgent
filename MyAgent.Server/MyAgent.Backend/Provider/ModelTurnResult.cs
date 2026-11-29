using MyAgent.Backend.Conversation;
using MyAgent.Backend.Core;

namespace MyAgent.Backend.Provider;

public abstract record ModelTurnResult
{
	// Model 호출 한 번이 끝난 뒤 다음 행동을 나타내는 Discriminated Union입니다.
	// 호출하는 쪽에서 Pattern Matching으로 루프를 제어합니다.

	public sealed record Continue(AssistantSpan CompletedSpan) : ModelTurnResult;
		// 서버가 Turn을 일시 중지했습니다(Claude의 pause_turn). Tool 실행 없이 다음 호출로 이어갑니다.

	public sealed record ExecuteTools(AssistantSpan CompletedSpan, IReadOnlyList<Block.ToolUse> ToolCalls) : ModelTurnResult;
		// Tool 실행이 필요합니다. 실행 후 다음 호출을 계속합니다.

	public sealed record EndSpan(AssistantSpan CompletedSpan) : ModelTurnResult;
		// 대화가 완료되었습니다.
}
