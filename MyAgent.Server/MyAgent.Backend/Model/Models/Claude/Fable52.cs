using MyAgent.Backend.Model.Attributes;
using MyAgent.Backend.Provider;

namespace MyAgent.Backend.Model.Models.Claude;

[AgentModel(Order = 0)]
public sealed class Fable52 : IModel
{
	// Claude Fable 5.2 Model 정의입니다. (교재는 5.1, 최신 5.2로 교체)
	// 생각을 끌 수 없습니다.

	public const string ModelId = "claude-fable-5-2";
	public string Id => ModelId;
	public string DisplayName => "Fable 5.2";
	public string Description => "가장 어렵고 긴 작업을 위한, 지능이 가장 높은 Model입니다.";
	public ModelProvider Provider => ModelProvider.Claude;
	public int MaxOutputTokens => 128_000;
	public int ContextWindow => 1_000_000;
	public ThinkingSupport Thinking => ThinkingSupport.AlwaysOn;
	public IReadOnlyList<EffortLevel> Efforts => Enum.GetValues<EffortLevel>();
	public EffortLevel DefaultEffort => EffortLevel.High;
	public EffortLevel? MaxEffortWithoutThinking => null;
}
