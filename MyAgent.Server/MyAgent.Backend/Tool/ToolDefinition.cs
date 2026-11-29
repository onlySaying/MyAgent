using System.Text.Json;

namespace MyAgent.Backend.Tool;

public sealed record ToolDefinition(string Name, string Description, JsonElement InputSchema);
	// Model에게 보낼 Tool 정의입니다. 이름, 설명, 입력 JSON Schema를 담습니다.
	// 회사마다 담는 칸의 이름만 다르므로(Claude는 input_schema, OpenAI는 parameters), 옮겨 담는 일은 Provider가 합니다.
