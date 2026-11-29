using MyAgent.Backend.Provider;

namespace MyAgent.Backend.Model;

public interface IModel
{
	// Model 정의 인터페이스입니다. Model 클래스마다 이 인터페이스를 구현합니다.
	// 회사와 상관없는 칸만 둡니다. 회사의 요청 모양으로 바꾸는 일은 Provider가 이 칸들을 읽어서 합니다.

	string Id { get; }
		// API에 보내는 Model ID입니다(예: "claude-opus-5-5").

	string DisplayName { get; }
		// UI에 표시할 Model 이름입니다(예: "Opus 5.5").

	string Description { get; }
		// Model 설명입니다.

	ModelProvider Provider { get; }
		// 이 Model을 내놓은 회사입니다. 그 회사의 Provider가 이 Model을 부릅니다.

	int MaxOutputTokens { get; }
		// Max Output Token 수입니다.

	int ContextWindow { get; }
		// Context Window 크기입니다.

	ThinkingSupport Thinking { get; }
		// 생각을 끌 수 있는지입니다.

	IReadOnlyList<EffortLevel> Efforts { get; }
		// 이 Model이 받는 Effort Level입니다. 비어 있으면 Effort Level이 없는 Model입니다.

	EffortLevel DefaultEffort { get; }
		// Effort Level을 따로 고르지 않았을 때 쓰는 단계입니다.

	EffortLevel? MaxEffortWithoutThinking { get; }
		// 생각을 껐을 때 쓸 수 있는 가장 높은 Effort Level입니다. null이면 제한이 없습니다.
}
