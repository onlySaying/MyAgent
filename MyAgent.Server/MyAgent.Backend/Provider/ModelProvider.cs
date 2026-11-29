namespace MyAgent.Backend.Provider;

public enum ModelProvider
{
	// Model을 내놓는 회사입니다.
	// 회사마다 요청과 응답의 모양이 달라서, 회사마다 Provider(IModelProvider)가 하나씩 있습니다.

	Claude
		// Anthropic의 Claude입니다. Claude SDK(NuGet의 Anthropic Package)로 부릅니다.
}
