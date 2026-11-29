using MyAgent.Backend.Conversation;
using MyAgent.Backend.Model;
using MyAgent.Backend.Tool;

namespace MyAgent.Backend.Provider;

public sealed record ModelRequest
{
	// Model 호출 하나에 필요한 재료입니다.
	// 어느 회사의 요청 모양으로 바꿀지는 Provider가 정합니다.

	public required IModel Model { get; init; }
		// 부를 Model의 정의입니다. Provider는 여기서 Model ID와 그 Model의 사정(생각을 끌 수 있는지 등)을 읽습니다.

	public required int MaxTokens { get; init; }
		// 이번 답에 쓸 수 있는 최대 Token 수입니다.

	public string? SystemPrompt { get; init; }
		// Model에게 주는 지시(System Prompt)입니다. 비어 있으면 보내지 않습니다.

	public required IReadOnlyList<MessageSpan> Messages { get; init; }
		// 지금까지의 대화 기록입니다.

	public IReadOnlyList<ToolDefinition> Tools { get; init; } = [];
		// Model이 쓸 수 있는 Tool의 정의입니다. 비어 있으면 Tool 없이 부릅니다.

	public bool bThinking { get; init; } = true;
		// 생각을 켤지입니다. 생각을 끌 수 없는 Model은 이 값과 상관없이 켭니다.

	public EffortLevel? Effort { get; init; }
		// 생각과 답에 들이는 노력의 단계입니다. 비어 있으면 보내지 않아 Model의 기본값을 씁니다.
}
