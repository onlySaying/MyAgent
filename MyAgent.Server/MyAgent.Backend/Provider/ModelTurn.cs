namespace MyAgent.Backend.Provider;

public sealed class ModelTurn
{
	// Model 호출 한 번의 결과를 담는 그릇입니다. StreamAsync가 끝나면 채워져 있습니다.
	// IAsyncEnumerable을 돌려주는 메서드는 값을 따로 돌려줄 수 없으므로, 부르는 쪽이 빈 그릇을 넘깁니다.

	public ModelTurnResult? Result { get; set; }
		// 다음 행동과 완성된 AssistantSpan입니다.
}
