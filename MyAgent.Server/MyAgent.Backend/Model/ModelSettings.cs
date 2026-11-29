using System.Text.Json;
using System.Text.Json.Nodes;
using MyAgent.Backend.Core;
using MyAgent.Backend.Model.Models.Claude;

namespace MyAgent.Backend.Model;

public sealed class ModelSettings(ModelRegistry Registry)
{
	// 지금 고른 Model, 생각 켜기, Effort Level을 들고 있는 Singleton입니다.
	// 값을 바꾸면 다음 호출부터 바로 쓰이고, ~/.myagent/ModelSettings.json에 저장됩니다.
	// 회사를 모릅니다. 값을 회사의 요청 모양으로 바꾸는 일은 Provider가 합니다.

	private readonly string ConfigPath = Path.Combine(AgentPaths.UserConfigDir, "ModelSettings.json");
		// 설정 파일 경로입니다.

	private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = true };
		// JSON 직렬화 옵션입니다.

	private IModel CurrentModel = new Opus55();
		// 지금 고른 Model입니다. 처음에는 Opus 5.5입니다.

	private bool ThinkingEnabled = true;
		// 생각 켜기의 백킹 필드입니다. 생각을 끌 수 있는 Model에서만 쓰입니다.

	private EffortLevel CurrentEffort = EffortLevel.Medium;
		// Effort Level의 백킹 필드입니다. 처음 값은 Opus 5.5의 기본값입니다.

	public IModel Current => CurrentModel;
		// 지금 고른 Model입니다.

	public event Action? OnChanged;
		// Model, 생각 켜기, Effort Level 중 하나가 바뀌면 발생합니다. 설정에 따라 모양이 달라지는 UI가 구독합니다.

	public void Select(IModel Model)
	{
		// Model을 바꿉니다. 지금 Effort Level을 새 Model에서 쓸 수 없으면 쓸 수 있는 단계로 바꿉니다.

		CurrentModel = Model;
		CurrentEffort = Fit(CurrentEffort);
		Save();
		OnChanged?.Invoke();
	}

	public bool bThinkingEnabled
	{
		// 생각을 켤지입니다. 생각을 끌 수 없는 Model이면 늘 true입니다.
		// 생각을 끄면 쓸 수 없게 되는 Effort Level이 있으므로, 바꿀 때 Effort Level도 맞춥니다.

		get => CurrentModel.Thinking == ThinkingSupport.AlwaysOn || ThinkingEnabled;
		set
		{
			ThinkingEnabled = value;
			CurrentEffort = Fit(CurrentEffort);
			Save();
			OnChanged?.Invoke();
		}
	}

	public EffortLevel Effort
	{
		// Model이 생각과 답에 들이는 노력의 단계입니다.

		get => CurrentEffort;
		set
		{
			CurrentEffort = Fit(value);
			Save();
			OnChanged?.Invoke();
		}
	}

	public bool CanUse(EffortLevel Level)
	{
		// 지금 Model과 생각 설정에서 이 Effort Level을 쓸 수 있는지 봅니다.

		if (!CurrentModel.Efforts.Contains(Level))
			return false;

		if (!bThinkingEnabled && CurrentModel.MaxEffortWithoutThinking is { } Max && Level > Max)
			// 생각을 끄면 받지 않는 단계입니다.
			return false;

		return true;
	}

	private EffortLevel Fit(EffortLevel Level)
	{
		// 쓸 수 없는 Effort Level을 쓸 수 있는 단계로 바꿉니다.
		// 생각을 꺼서 막혔으면 끈 채로 쓸 수 있는 가장 높은 단계로, Model이 받지 않는 단계면 그 Model의 기본값으로 바꿉니다.

		if (CanUse(Level))
			return Level;

		if (CurrentModel.Efforts.Contains(Level) && CurrentModel.MaxEffortWithoutThinking is { } Max)
			return Max;

		return CurrentModel.DefaultEffort;
	}

	private void Save()
	{
		// 현재 설정을 파일에 저장합니다. 디렉토리가 없으면 생성합니다.

		string Dir = Path.GetDirectoryName(ConfigPath)!;
		if (!Directory.Exists(Dir))
			Directory.CreateDirectory(Dir);

		JsonObject Root = new()
		{
			["model"] = CurrentModel.Id,
			["thinking_enabled"] = ThinkingEnabled,
			["effort"] = CurrentEffort.ToString().ToLowerInvariant()
				// 회사와 상관없는 이름으로 저장합니다(예: "extrahigh").
		};

		File.WriteAllText(ConfigPath, Root.ToJsonString(JsonOptions));
	}

	public void Load()
	{
		// 설정 파일에서 로드합니다. ModelRegistry가 Model을 찾은 뒤에 불러야 합니다.

		if (!File.Exists(ConfigPath))
			return;

		string Json = File.ReadAllText(ConfigPath);
		JsonNode? Root = JsonNode.Parse(Json);
		if (Root is null)
			return;

		if (Root["model"]?.GetValue<string>() is { } ModelId && Registry.FindById(ModelId) is { } Found)
			CurrentModel = Found;

		if (Root["thinking_enabled"] is not null)
			ThinkingEnabled = Root["thinking_enabled"]!.GetValue<bool>();

		if (Root["effort"]?.GetValue<string>() is { } EffortText && Enum.TryParse(EffortText, true, out EffortLevel ParsedEffort))
			CurrentEffort = ParsedEffort;

		CurrentEffort = Fit(CurrentEffort);
			// 파일을 손으로 고쳤거나 Model 정의가 바뀌었을 수 있으므로 한 번 맞춥니다.
	}
}
