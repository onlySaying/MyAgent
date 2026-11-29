using MyAgent.Backend.Core;

namespace MyAgent.Backend.Conversation;

public sealed class AssistantSpan
{
	// Model 호출 1회의 결과입니다.
	// Assistant 응답 블록을 포함합니다.

	public required IReadOnlyList<Block> AssistantBlocks { get; init; }
		// Assistant 응답 블록 목록입니다.
}
