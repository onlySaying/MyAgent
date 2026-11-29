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

	public sealed record Done : ChatEvent;
		// Stream 종료입니다.
}
