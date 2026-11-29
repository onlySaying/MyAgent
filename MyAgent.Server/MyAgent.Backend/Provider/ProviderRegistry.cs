namespace MyAgent.Backend.Provider;

public sealed class ProviderRegistry(IEnumerable<IModelProvider> Providers)
{
	// 등록된 Provider를 모아 두고, 일에 맞는 Provider를 골라 줍니다.
	// 대화를 맡는 Provider(Main)와 보조 호출을 맡는 Provider(HelperProvider)는 이 클래스만 정합니다.

	public IReadOnlyList<IModelProvider> All { get; } = Providers.ToList();
		// 등록된 모든 Provider입니다.

	public IModelProvider Main => All[0];
		// 대화를 맡는 Provider입니다. 지금은 하나뿐입니다. 6장에서 화면에서 고른 Model의 회사로 정합니다.

	public IModelProvider HelperProvider => Main;
		// 보조 호출(웹 검색, 요약)을 맡는 Provider입니다. 기본은 대화를 맡은 회사입니다.

	public string HelperModel => HelperProvider.SmallModel;
		// 보조 호출에 쓰는 Model입니다. 기본은 그 회사의 작은 Model입니다. 8장에서 설정으로 바꿀 수 있게 합니다.
}
