namespace MyAgent.Backend.Tool;

public sealed record ToolResult(bool bIsSuccess, string Content)
{
	// Tool 실행 결과입니다.
	// bIsSuccess: 실행 성공 여부입니다.
	// Content: 실행 결과 또는 에러 메시지입니다.

	public static ToolResult Success(string Content) => new(true, Content);
		// 성공 결과를 생성합니다.

	public static ToolResult Error(string Error) => new(false, Error);
		// 에러 결과를 생성합니다. "ERROR:" 접두사 없이 원문 그대로 저장합니다.
}
