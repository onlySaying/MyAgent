namespace MyAgent.Backend.Conversation;

public sealed class MessageSpan
{
	// User Message 1건과 그에 대한 Agentic Assistant(Agentic Loop, Agentic Harness) 응답 전체를 포함하는 구간입니다.
	// Model이 Tool을 반복 호출하면 AssistantSpan이 여러 개 쌓입니다.

	public UserInput? UserInput { get; init; }
		// 사용자 입력입니다.

	public List<AssistantSpan> AssistantSpans { get; } = [];
		// 이 메시지에서 수행된 Model 호출 결과 목록입니다.
}
