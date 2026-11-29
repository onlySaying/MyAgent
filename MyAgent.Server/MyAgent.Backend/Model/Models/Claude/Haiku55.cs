using MyAgent.Backend.Model.Attributes;
using MyAgent.Backend.Provider;

namespace MyAgent.Backend.Model.Models.Claude;

[AgentModel(Order = 3)]
public sealed class Haiku55 : IModel
{
	// Claude Haiku 5.5 Model 정의입니다.
	// 생각을 끌 수 있고, 끄면 Effort Level은 High까지만 받습니다.

	public const string ModelId = "claude-haiku-5-5";
	public string Id => ModelId;
	public string DisplayName => "Haiku 5.5";
	public string Description => "가장 빠르고 값이 싼 Model입니다.";
	public ModelProvider Provider => ModelProvider.Claude;
	public int MaxOutputTokens => 128_000;
	public int ContextWindow => 1_000_000;
	public ThinkingSupport Thinking => ThinkingSupport.Optional;
	public IReadOnlyList<EffortLevel> Efforts => Enum.GetValues<EffortLevel>();
	public EffortLevel DefaultEffort => EffortLevel.Medium;
	public EffortLevel? MaxEffortWithoutThinking => EffortLevel.High;
}
