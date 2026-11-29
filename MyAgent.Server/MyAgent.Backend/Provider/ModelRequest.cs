using MyAgent.Backend.Conversation;
using MyAgent.Backend.Tool;

namespace MyAgent.Backend.Provider;

public sealed record ModelRequest
{
	// Model 호출 하나에 필요한 재료입니다.
	// 어느 회사의 요청 모양으로 바꿀지는 Provider가 정합니다.

	public required string Model { get; init; }
		// Model ID입니다(예: "claude-opus-5-5").

	public required int MaxTokens { get; init; }
		// 이번 답에 쓸 수 있는 최대 Token 수입니다.

	public string? SystemPrompt { get; init; }
		// Model에게 주는 지시(System Prompt)입니다. 비어 있으면 보내지 않습니다.

	public required IReadOnlyList<MessageSpan> Messages { get; init; }
		// 지금까지의 대화 기록입니다.

	public IReadOnlyList<ToolDefinition> Tools { get; init; } = [];
		// Model이 쓸 수 있는 Tool의 정의입니다. 비어 있으면 Tool 없이 부릅니다.
}
