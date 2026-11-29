using MyAgent.Backend.Provider;

namespace MyAgent.Backend.Core;

public abstract record Block
{
	// Model 응답의 Content Block입니다.
	// 회사 SDK의 타입 대신 도메인 전체에서 사용합니다.

	public sealed record Text(string Content) : Block;
		// 텍스트 응답 블록입니다.

	public sealed record Thinking(string Content, ProviderPayload? Payload) : Block;
		// 생각(Thinking) 블록입니다.
		// Content는 화면에 보일 생각이고, Payload는 그 생각을 만든 회사의 Model만 다시 읽는 데이터입니다.

	public sealed record ToolUse(string Id, string Name, string InputJson) : Block;
		// Tool Call(Tool Use) 블록입니다.
}
