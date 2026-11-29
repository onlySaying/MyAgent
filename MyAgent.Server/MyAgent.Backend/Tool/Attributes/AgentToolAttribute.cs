namespace MyAgent.Backend.Tool.Attributes;

[AttributeUsage(AttributeTargets.Class, Inherited = false)]
public sealed class AgentToolAttribute(string name, string description) : Attribute
{
	// ToolRegistry가 자동 스캔하는 Tool 마커 어트리뷰트입니다.
	// Model에게 보낼 Tool 이름과 설명을 지정합니다.

	public string Name { get; } = name;
		// Model에게 보낼 Tool 이름입니다.

	public string Description { get; } = description;
		// Model에게 보여 줄 Tool 설명입니다.
}
