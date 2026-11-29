namespace MyAgent.Backend.Agent;

public sealed class AgentSession
{
	// Agentic Harness(Agentic Loop, Agentic Assistant) Session입니다.
	// Agentic Harness(Agentic Loop, Agentic Assistant) 한 명이 유지하는 상태(지금은 대화 히스토리)를 보관합니다.

	public Conversation.Conversation Conversation { get; } = new();
		// 이 Session의 대화 히스토리입니다.
}
