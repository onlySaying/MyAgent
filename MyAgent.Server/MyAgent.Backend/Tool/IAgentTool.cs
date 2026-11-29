using System.Text.Json;
using MyAgent.Backend.Agent;

namespace MyAgent.Backend.Tool;

public interface IAgentTool
{
	//-----------------------------------------------------------------------------
	// IAgentTool
	//-----------------------------------------------------------------------------

	// Agentic Harness(Agentic Loop, Agentic Assistant) Tool 실행 인터페이스입니다.
	// [AgentTool] 어트리뷰트와 함께 구현하면 ToolRegistry가 자동 스캔합니다.

	Task<ToolResult> ExecuteAsync(string InputJson, AgentSession Session, CancellationToken Ct = default);
		// Tool을 실행하고 결과를 반환합니다.
}

public abstract class AgentTool<TInput> : IAgentTool
{
	//-----------------------------------------------------------------------------
	// AgentTool<TInput>
	//-----------------------------------------------------------------------------

	// 타입 안전한 Tool 기본 클래스입니다.
	// JSON 입력을 TInput 레코드로 자동 역직렬화합니다.
	// 예:
	//public sealed record Input(
	//    [property: JsonPropertyName("city")]
	//    [property: Description("날씨를 조회할 도시 이름 (예: 'Seoul', 'Busan')")]
	//    string City,
	//
	//    [property: JsonPropertyName("unit")]
	//    [property: Description("온도 단위: 'celsius' 또는 'fahrenheit' (기본값: celsius)")]
	//    string? Unit = null);

	public Task<ToolResult> ExecuteAsync(string InputJson, AgentSession Session, CancellationToken Ct = default)
	{
		// JSON 문자열을 TInput으로 역직렬화하여 실행합니다.

		TInput Input = JsonSerializer.Deserialize<TInput>(InputJson) ?? throw new ArgumentException($"Failed to deserialize {typeof(TInput).Name}.");
		return ExecuteAsync(Input, Session, Ct);
	}

	protected abstract Task<ToolResult> ExecuteAsync(TInput Input, AgentSession Session, CancellationToken Ct);
		// 타입 안전한 Tool 실행 메서드입니다.
}
