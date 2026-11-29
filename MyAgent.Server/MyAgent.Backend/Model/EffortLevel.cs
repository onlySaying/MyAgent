namespace MyAgent.Backend.Model;

public enum EffortLevel
{
	// Model이 생각과 답에 들이는 노력의 단계입니다. 회사와 상관없는 다섯 단계입니다.
	// 회사의 API 값으로 바꾸는 일은 Provider가 합니다.
	// 아래로 갈수록 큽니다. 크기를 비교할 수 있습니다(예: Level > EffortLevel.High).

	Low,
		// 빠르게 답합니다. 쉬운 일은 생각을 건너뜁니다.

	Medium,
		// 속도와 깊이의 균형입니다.

	High,
		// 복잡한 일을 깊게 생각합니다.

	ExtraHigh,
		// High보다 더 자주, 더 깊게 생각합니다. 오래 걸리는 작업에 맞습니다.

	Max
		// 생각에 제한을 두지 않습니다. 가장 느리고 Token을 가장 많이 씁니다.
}
