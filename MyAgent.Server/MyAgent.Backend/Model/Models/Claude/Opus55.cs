using MyAgent.Backend.Model.Attributes;
using MyAgent.Backend.Provider;

namespace MyAgent.Backend.Model.Models.Claude;

[AgentModel(Order = 1)]
public sealed class Opus55 : IModel
{
	// Claude Opus 5.5 Model 정의입니다.
	// 생각을 끌 수 없습니다.

	public const string ModelId = "claude-opus-5-5";
	public string Id => ModelId;
	public string DisplayName => "Opus 5.5";
	public string Description => "장시간 Agentic Loop(Agentic Harness, Agentic Assistant) 작업과 코딩에 강한 Model입니다.";
	public ModelProvider Provider => ModelProvider.Claude;
	public int MaxOutputTokens => 128_000;
	public int ContextWindow => 1_000_000;
	public ThinkingSupport Thinking => ThinkingSupport.AlwaysOn;
	public IReadOnlyList<EffortLevel> Efforts => Enum.GetValues<EffortLevel>();
	public EffortLevel DefaultEffort => EffortLevel.Medium;
	public EffortLevel? MaxEffortWithoutThinking => null;
}
