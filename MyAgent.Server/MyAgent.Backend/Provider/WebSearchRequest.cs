using System.Text.Json.Serialization;

namespace MyAgent.Backend.Provider;

public sealed record WebSearchRequest
{
	// 웹 검색 한 번의 재료입니다. 어느 회사의 검색 Tool로 찾을지는 Provider가 정합니다.

	public required string Model { get; init; }
		// 검색을 맡길 Model ID입니다(보조 Model).

	public required string SystemPrompt { get; init; }
		// 검색을 맡은 Model에게 주는 지시입니다.

	public required string Prompt { get; init; }
		// 무엇을 찾을지 적은 글입니다.

	public IReadOnlyList<string>? AllowedDomains { get; init; }
		// 이 도메인의 결과만 받습니다.

	public IReadOnlyList<string>? BlockedDomains { get; init; }
		// 이 도메인의 결과는 받지 않습니다.

	public int MaxUses { get; init; } = 30;
		// 한 번 부를 때 검색을 몇 번까지 하게 할지입니다.
}

public sealed record WebSearchResult(
	// 검색 결과 하나입니다. 회사와 상관없이 이 모양으로 Tool 결과(JSON)에 담습니다.
	[property: JsonPropertyName("title")] string Title,
	[property: JsonPropertyName("url")] string Url,
	[property: JsonPropertyName("page_age")] string? PageAge);
