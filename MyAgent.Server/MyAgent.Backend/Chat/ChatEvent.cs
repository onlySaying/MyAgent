namespace MyAgent.Backend.Chat;

public abstract record ChatEvent
{
	// Agentic Harness(Agentic Loop, Agentic Assistant)에서 UI로 전달되는 Streaming 이벤트입니다.
	// 어느 회사의 Model이든 Provider가 이 이벤트로 바꿔 보냅니다.

	public sealed record Assistant(string Content) : ChatEvent;
		// Model의 답 글 조각입니다.

	public sealed record Thinking(string Content) : ChatEvent;
		// Model의 생각 조각입니다.

	public sealed record ToolStart(string ToolUseId, string Name, string Input) : ChatEvent;
		// Tool 실행 시작입니다.

	public sealed record ToolEnd(string ToolUseId, string Name, string Result) : ChatEvent;
		// Tool 실행 결과입니다.

	public sealed record Usage(long InputTokens, long CacheReadTokens, long CacheWriteTokens, long OutputTokens) : ChatEvent;
		// Model 호출 한 번의 Token 사용량입니다. 교재보다 앞서 측정용으로 넣었습니다(교재는 16장).

	public sealed record Done : ChatEvent;
		// Stream 종료입니다.
}
