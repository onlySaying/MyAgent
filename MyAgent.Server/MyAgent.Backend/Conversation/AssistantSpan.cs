using MyAgent.Backend.Core;

namespace MyAgent.Backend.Conversation;

public sealed class AssistantSpan
{
	// Model 호출 1회의 결과입니다.
	// Assistant 응답 블록과 Tool 실행 결과를 포함합니다.

	public required IReadOnlyList<Block> AssistantBlocks { get; init; }
		// Assistant 응답 블록 목록입니다.

	public sealed record ToolExecution(string ToolUseId, string Name, string Output, bool bIsError);
		// Tool 실행 결과 레코드입니다.

	public List<ToolExecution> ToolExecutions { get; } = [];
		// Tool 실행 결과 목록입니다. Tool Call(Tool Use)이 없으면 비어 있습니다.
}
