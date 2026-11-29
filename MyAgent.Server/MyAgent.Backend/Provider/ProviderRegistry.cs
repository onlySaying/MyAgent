using MyAgent.Backend.Model;

namespace MyAgent.Backend.Provider;

public sealed class ProviderRegistry(IEnumerable<IModelProvider> Providers, ModelSettings Settings, ModelRegistry Models)
{
	// 등록된 Provider를 모아 두고, 일에 맞는 Provider를 골라 줍니다.
	// 대화를 맡는 Provider(Main)와 보조 호출을 맡는 Provider(HelperProvider)는 이 클래스만 정합니다.

	public IReadOnlyList<IModelProvider> All { get; } = Providers.ToList();
		// 등록된 모든 Provider입니다.

	public IModelProvider Main => Find(Settings.Current.Provider);
		// 대화를 맡는 Provider입니다. 화면에서 고른 Model의 회사입니다.

	public IModelProvider HelperProvider => Main;
		// 보조 호출(웹 검색, 요약)을 맡는 Provider입니다. 기본은 대화를 맡은 회사입니다.

	public IModel HelperModel => Models.FindById(HelperProvider.SmallModel) ?? Settings.Current;
		// 보조 호출에 쓰는 Model입니다. 기본은 그 회사의 작은 Model이고, 목록에 없으면 지금 Model을 씁니다. 8장에서 설정으로 바꿀 수 있게 합니다.

	public IModelProvider Find(ModelProvider Kind) => All.First(P => P.Kind == Kind);
		// 회사로 Provider를 찾습니다.
}
