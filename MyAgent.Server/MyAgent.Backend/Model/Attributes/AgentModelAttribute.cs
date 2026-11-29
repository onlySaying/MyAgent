namespace MyAgent.Backend.Model.Attributes;

[AttributeUsage(AttributeTargets.Class, Inherited = false)]
public sealed class AgentModelAttribute : Attribute
{
	// ModelRegistry가 자동 스캔하는 Model 마커 어트리뷰트입니다.

	public bool bIsLegacy { get; set; } = false;
		// 레거시 Model 여부입니다. true면 목록에 넣지 않습니다.

	public int Order { get; set; } = 100;
		// 정렬 순서입니다. 낮을수록 먼저 표시됩니다.
}
