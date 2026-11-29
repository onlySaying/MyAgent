using System.Text.Json;
using System.Text.Json.Nodes;

namespace MyAgent.Backend.Auth;

public sealed class AuthConfig
{
	// API Key 파일(AuthConfig.json)을 읽고 쓰는 클래스

	private readonly string ConfigPath = Path.Combine(
		Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
		".myagent", "AuthConfig.json");
		// AuthConfig.json 파일 경로

	private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = true };
		// JSON 직렬화 옵션.

	private readonly Dictionary<string, string> Keys = new();
		// 파일에 있던 키-값 쌍들은 모두 담아 두었다가 저장할 때 그대로 다시 사용

	public string? GetKey(string Name) => Keys.GetValueOrDefault(Name);
		// API Key Getter

	public bool HasKey(string Name) => !string.IsNullOrWhiteSpace(GetKey(Name));
		// API Key가 있는지 확인

	public void SetKey(string Name, string Key)
	{
		// API Key 추가

		Keys[Name] = Key;
		Save();
	}

	private void Save()
	{
		// API Key들을 파일에 쓰기. 디렉터리가 없으면 생성.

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
		// AuthConfig.json 파일 읽기.

		if (!File.Exists(ConfigPath))
			return;

		string Json = File.ReadAllText(ConfigPath);
		JsonObject? Root = JsonNode.Parse(Json)?.AsObject();
		if (Root is null)
			return;

		foreach (KeyValuePair<string, JsonNode?> Field in Root)
		{
			string? Key = Field.Value?.GetValue<string>();
			if (Key is not null)
				Keys[Field.Key] = Key;
		}
	}
}
