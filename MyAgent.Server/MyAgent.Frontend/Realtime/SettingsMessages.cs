using MyAgent.Backend.Model;
using MyAgent.Backend.Provider.Claude;
using MyAgent.Backend.Provider;

namespace MyAgent.Frontend.Realtime;

// settings.state 메시지의 내용입니다. 교재 6.5~6.9절의 Blazor 화면이 Singleton을 직접 읽던 것을,
// 여기서는 한 번 모양을 정해 JSON으로 보냅니다.

public sealed record ModelInfoDto(
	string Id,
	string DisplayName,
	string Description,
	string Thinking,
		// "alwaysOn" | "optional" | "optionalUpFront"
	IReadOnlyList<string> Efforts,
	string DefaultEffort,
	string? MaxEffortWithoutThinking);

public sealed record SettingsStateDto(
	IReadOnlyList<ModelInfoDto> Models,
	string ModelId,
	bool ThinkingEnabled,
	string Effort,
	IReadOnlyList<string> UsableEfforts,
		// 지금 Model과 생각 설정에서 고를 수 있는 Effort Level입니다. 화면은 이것만 켜 둡니다.
	string AuthMode);
		// "apiKey" | "antLogin"

public static class SettingsMessages
{
	public static string ToWire(EffortLevel Level) => Level.ToString().ToLowerInvariant();
		// "ExtraHigh" → "extrahigh". ModelSettings.json에 저장하는 이름과 같습니다.

	public static string ToWire(ThinkingSupport Support) => Support switch
	{
		ThinkingSupport.AlwaysOn => "alwaysOn",
		ThinkingSupport.Optional => "optional",
		_ => "optionalUpFront"
	};

	public static SettingsStateDto BuildState(ModelRegistry Registry, ModelSettings Settings, ProviderRegistry Providers) => new(
		Models: Registry.CurrentModels.Select(M => new ModelInfoDto(
			M.Id, M.DisplayName, M.Description, ToWire(M.Thinking),
			M.Efforts.Select(ToWire).ToList(), ToWire(M.DefaultEffort),
			M.MaxEffortWithoutThinking is { } Max ? ToWire(Max) : null)).ToList(),
		ModelId: Settings.Current.Id,
		ThinkingEnabled: Settings.bThinkingEnabled,
		Effort: ToWire(Settings.Effort),
		UsableEfforts: Enum.GetValues<EffortLevel>().Where(Settings.CanUse).Select(ToWire).ToList(),
		AuthMode: Providers.Main is ClaudeProvider { UsesApiKey: true } ? "apiKey" : "antLogin");
}
