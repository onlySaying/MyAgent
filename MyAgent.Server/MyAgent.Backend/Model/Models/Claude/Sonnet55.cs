using MyAgent.Backend.Model.Attributes;
using MyAgent.Backend.Provider;

namespace MyAgent.Backend.Model.Models.Claude;

[AgentModel(Order = 2)]
public sealed class Sonnet55 : IModel
{
	// Claude Sonnet 5.5 Model 정의입니다.
	// 답하기 전의 생각만 끌 수 있고, 끄면 Effort Level은 High까지만 받습니다.

	public const string ModelId = "claude-sonnet-5-5";
	public string Id => ModelId;
	public string DisplayName => "Sonnet 5.5";
	public string Description => "속도와 지능의 균형을 갖춘 Model입니다.";
	public ModelProvider Provider => ModelProvider.Claude;
	public int MaxOutputTokens => 128_000;
	public int ContextWindow => 1_000_000;
	public ThinkingSupport Thinking => ThinkingSupport.OptionalUpFront;
	public IReadOnlyList<EffortLevel> Efforts => Enum.GetValues<EffortLevel>();
	public EffortLevel DefaultEffort => EffortLevel.High;
	public EffortLevel? MaxEffortWithoutThinking => EffortLevel.High;
}
