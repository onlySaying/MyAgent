namespace MyAgent.Backend.Model;

public enum ThinkingSupport
{
	// Model의 생각(Thinking)을 끌 수 있는지 나타냅니다.

	AlwaysOn,
		// 생각이 늘 켜져 있어 끌 수 없습니다. 생각의 양은 Effort Level로 조절합니다.

	Optional,
		// 생각을 끌 수 있습니다.

	OptionalUpFront
		// 답하기 전의 생각만 끌 수 있습니다. Tool 호출 사이에 쓰는 짧은 진행 메모는 남습니다.
}
