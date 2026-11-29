using System.Text.Json;
using System.Text.Json.Nodes;
using MyAgent.Backend.Core;

namespace MyAgent.Backend.Auth;

public sealed class AuthConfig
{
	// API Key 파일(AuthConfig.json)을 읽고 씁니다.
	// 파일의 칸 하나에 회사 하나의 키가 들어갑니다(예: "claude_api_key"). 어느 회사의 키인지는 부르는 쪽이 칸 이름으로 정합니다.

	private readonly string ConfigPath = Path.Combine(AgentPaths.UserConfigDir, "AuthConfig.json");
		// 설정 파일 경로입니다.

	private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = true };
		// JSON 직렬화 옵션입니다.

	private readonly Dictionary<string, string> Keys = new();
		// 칸 이름과 키입니다. 파일에 있던 칸은 모두 담아 두었다가 저장할 때 그대로 다시 씁니다.

	public string? GetKey(string Name) => Keys.GetValueOrDefault(Name);
		// 칸 이름으로 키를 찾습니다. 없으면 null입니다.

	public bool HasKey(string Name) => !string.IsNullOrWhiteSpace(GetKey(Name));
		// 그 칸에 키가 있는지 확인합니다.

	public void SetKey(string Name, string Key)
	{
		// 키를 넣고 파일에 저장합니다.

		Keys[Name] = Key;
		Save();
	}

	private void Save()
	{
		// 모든 칸을 파일에 저장합니다. 디렉토리가 없으면 생성합니다.

		string Dir = Path.GetDirectoryName(ConfigPath)!;
		if (!Directory.Exists(Dir))
			Directory.CreateDirectory(Dir);

		JsonObject Root = new();
		foreach (KeyValuePair<string, string> Pair in Keys)
			Root[Pair.Key] = Pair.Value;

		File.WriteAllText(ConfigPath, Root.ToJsonString(JsonOptions));
	}

	public void Load()
	{
		// 설정 파일을 로드합니다. 파일이 없으면 빈 설정을 유지합니다.

		if (!File.Exists(ConfigPath))
			return;

		string Json = File.ReadAllText(ConfigPath);
		JsonObject? Root = JsonNode.Parse(Json)?.AsObject();
		if (Root is null)
			return;

		foreach (KeyValuePair<string, JsonNode?> Field in Root)
		{
			// 칸마다 이름과 키를 담습니다.

			string? Key = Field.Value?.GetValue<string>();
			if (Key is not null)
				Keys[Field.Key] = Key;
		}
	}
}
