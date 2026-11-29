using System.Runtime.CompilerServices;
using MyAgent.Backend.Agent;
using MyAgent.Backend.Chat;
using MyAgent.Backend.Conversation;
using MyAgent.Backend.Core;

namespace MyAgent.Backend.Tool;

public sealed class ToolExecutor(ToolRegistry ToolRegistry)
{
	// Tool을 실행하고 결과를 AssistantSpan에 기록합니다.

	public async IAsyncEnumerable<ChatEvent> ExecuteAsync(Block.ToolUse ToolCall, AssistantSpan AssistantSpan, AgentSession Session, [EnumeratorCancellation] CancellationToken Ct = default)
	{
		// Tool을 실행하고 결과를 AssistantSpan의 ToolExecutions에 추가합니다.
		// 실행 전후로 ToolStart, ToolEnd 이벤트를 발행합니다.

		yield return new ChatEvent.ToolStart(ToolCall.Id, ToolCall.Name, ToolCall.InputJson);
			// Tool 시작 알림

		ToolResult Result = await ToolRegistry.ExecuteAsync(ToolCall.Name, ToolCall.InputJson, Session, Ct);
			// Tool 실행

		AssistantSpan.ToolExecution ToolExecution = new AssistantSpan.ToolExecution(ToolCall.Id, ToolCall.Name, Result.Content, !Result.bIsSuccess);
			// Tool 실행 결과 저장
		AssistantSpan.ToolExecutions.Add(ToolExecution);

		yield return new ChatEvent.ToolEnd(ToolCall.Id, ToolCall.Name, Result.Content);
			// Tool 종료 알림
	}
}
