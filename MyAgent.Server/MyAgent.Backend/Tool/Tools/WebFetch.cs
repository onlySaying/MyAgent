using System.Collections.Concurrent;
using System.ComponentModel;
using System.Net;
using System.Net.Sockets;
using System.Text.Json.Serialization;
using MyAgent.Backend.Agent;
using MyAgent.Backend.Conversation;
using MyAgent.Backend.Provider;
using MyAgent.Backend.Tool.Attributes;
using ReverseMarkdown;

namespace MyAgent.Backend.Tool.Tools;

[AgentTool("web_fetch", """
						Fetches content from a specified URL and processes it using an AI model.
						- Takes a URL and a prompt as input.
						- Fetches the URL content, converts HTML to markdown.
						- Processes the content with the prompt using a small, fast model.
						- Returns the model's response about the content.
						- Use this tool when you need to retrieve and analyze web content.

						Usage notes:
						  - The URL must be a fully-formed valid URL.
						  - HTTP URLs will be automatically upgraded to HTTPS.
						  - Local and private network addresses (localhost, 10.x, 192.168.x, and so on) are not allowed.
						  - When a URL redirects to a different host, the tool returns the new URL instead of its content. Call the tool again with that URL if you still need it.
						  - The prompt should describe what information you want to extract from the page.
						  - This tool is read-only and does not modify any files.
						  - Results may be summarized if the content is very large.
						  - Includes a self-cleaning cache (entries expire after 15 minutes) for faster responses when repeatedly accessing the same URL.
						""")]
	// 웹 페이지를 가져와 Markdown으로 변환한 뒤, AI 요약을 통해 사용자 Prompt에 답변합니다.
public class WebFetch(ProviderRegistry Providers, IHttpClientFactory HttpClientFactory) : AgentTool<WebFetch.Input>
{
	public sealed record Input(
		// web_fetch Tool의 입력 파라미터입니다.
		[property: JsonPropertyName("url")]
		[property: Description("The URL to fetch content from")]
		string Url,

		[property: JsonPropertyName("prompt")]
		[property: Description("Instructions describing what information to extract or summarize from the fetched page")]
		string Prompt);

	private const int MaxUrlLength = 2_000;
		// URL 최대 길이입니다.

	private const int MaxResponseBytes = 10 * 1024 * 1024;
		// HTTP 응답 본문 최대 길이입니다 (문자 10M개, 영문 기준 약 10MB).

	private const int MaxContentChars = 100_000;
		// 컨텐츠 자르기 임계값입니다 (100K자).

	private static readonly TimeSpan CacheTtl = TimeSpan.FromMinutes(15);
		// 캐시 TTL입니다 (15분).

	private const long MaxCacheBytes = 50 * 1024 * 1024;
		// 캐시 최대 크기입니다 (50MB).

	private const int SummaryMaxTokens = 4096;
		// 보조 Model 요약의 Max Output Token입니다.

	private sealed record CacheEntry(string Content, DateTime ExpiresAt, long SizeBytes);
		// 캐시 항목입니다.

	private static readonly ConcurrentDictionary<string, CacheEntry> Cache = new();
		// URL → (컨텐츠, 만료시각) 캐시입니다. 용량을 넘으면 만료가 가까운 항목부터 지웁니다.

	private static readonly HashSet<string> TrustedDomains =
		// 신뢰 도메인 목록입니다. 이 도메인의 컨텐츠는 짧으면 원문 그대로, 길면 저작권 제한이 없는 요약 지침으로 전달합니다.
	[
		"dev.epicgames.com",
		"docs.unrealengine.com",
		"learn.microsoft.com",
		"developer.mozilla.org",
		"docs.github.com",
		"docs.python.org",
		"docs.docker.com",
		"docs.aws.amazon.com",
		"cloud.google.com",
		"docs.oracle.com",
		"docs.unity3d.com",
		"docs.godotengine.org",
		"kubernetes.io",
		"react.dev",
		"vuejs.org",
		"angular.dev",
		"nextjs.org",
		"nuxt.com",
		"svelte.dev",
		"tailwindcss.com",
		"typescriptlang.org",
		"rust-lang.org",
		"go.dev",
		"dotnet.microsoft.com",
		"kotlinlang.org",
		"docs.swift.org",
		"docs.flutter.dev",
		"pytorch.org",
		"numpy.org",
		"pandas.pydata.org",
		"graphql.org",
		"www.terraform.io"
	];

	private static readonly Converter MarkdownConverter = new(new Config
	{
		// HTML → Markdown 변환기입니다.

		GithubFlavored = true,
		Tags = { Unknown = Config.UnknownTagsOption.Bypass },
		Formatting = { RemoveComments = true },
		Links = { SmartHref = true }
	});

	protected override async Task<ToolResult> ExecuteAsync(Input Args, AgentSession Session, CancellationToken Ct)
	{
		// URL에서 컨텐츠를 가져와 AI 요약을 수행합니다.

		if (Providers.HelperProvider.CheckReady() is { } Problem)
			// 1. 보조 Model을 부를 수 있는지 확인
			return ToolResult.Error(Problem);

		string? ValidatedUrl = ValidateUrl(Args.Url, out string? UrlError);
			// 2. URL 검증 및 HTTPS 승격
		if (ValidatedUrl is null)
			return ToolResult.Error(UrlError!);

		if (TryGetCached(ValidatedUrl, out string? CachedContent))
			// 3. 캐시 조회 — 히트 시 Fetch 건너뛰고 바로 요약
			return await ApplyWithHelperAsync(CachedContent!, Args.Prompt, ValidatedUrl, Ct);

		string Content;
			// 4. HTTP Fetch
		try
		{
			Content = await FetchAsync(ValidatedUrl, Ct);
		}
		catch (TaskCanceledException)
		{
			return ToolResult.Error($"Request timed out: {ValidatedUrl}");
		}
		catch (HttpRequestException Ex)
		{
			return ToolResult.Error($"HTTP request failed: {Ex.Message}");
		}

		SetCache(ValidatedUrl, Content);
			// 5. 캐시 저장

		return await ApplyWithHelperAsync(Content, Args.Prompt, ValidatedUrl, Ct);
			// 6. AI 요약
	}

	private static string? ValidateUrl(string RawUrl, out string? Error)
	{
		// URL을 검증하고 HTTPS로 승격합니다. 실패 시 null과 에러 메시지를 반환합니다.

		Error = null;

		if (string.IsNullOrWhiteSpace(RawUrl))
		{
			// 빈 URL 차단

			Error = "URL is empty.";
			return null;
		}

		if (RawUrl.Length > MaxUrlLength)
		{
			// 길이 제한

			Error = $"URL is too long (max {MaxUrlLength} characters).";
			return null;
		}

		string Url = RawUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
			// HTTP → HTTPS 승격
			? "https://" + RawUrl[7..]
			: RawUrl;

		if (!Uri.TryCreate(Url, UriKind.Absolute, out Uri? Parsed))
		{
			// URL 형식 검증

			Error = $"Invalid URL: {RawUrl}";
			return null;
		}

		if (Parsed.Scheme != "https")
		{
			// HTTPS만 허용 (ftp:// 등 차단)

			Error = "Only HTTPS URLs are supported.";
			return null;
		}

		if (!string.IsNullOrEmpty(Parsed.UserInfo))
		{
			// Authentication 정보 포함 차단 (예: https://user:pass@host)

			Error = "URLs with credentials are not supported.";
			return null;
		}

		return Url;
	}

	private static bool TryGetCached(string Url, out string? Content)
	{
		// 캐시에서 컨텐츠를 조회합니다. 만료된 항목은 없는 것으로 봅니다(삭제는 CleanExpired가 합니다).

		if (Cache.TryGetValue(Url, out CacheEntry? Entry) && Entry.ExpiresAt > DateTime.UtcNow)
		{
			Content = Entry.Content;
			return true;
		}

		Content = null;
		return false;
	}

	private async Task<string> FetchAsync(string Url, CancellationToken Ct)
	{
		// URL에서 컨텐츠를 가져와 Markdown으로 변환합니다.
		// text/html이면 ReverseMarkdown으로 변환하고, 나머지는 패스스루합니다.

		Uri Target = new(Url);
		if (await CheckPublicHostAsync(Target, Ct) is { } Blocked)
			// 내 PC나 사설망 같은 내부 주소는 가져오지 않습니다.
			throw new HttpRequestException(Blocked);

		HttpClient Client = HttpClientFactory.CreateClient("WebFetch");

		using HttpResponseMessage Response = await Client.GetAsync(Url, HttpCompletionOption.ResponseHeadersRead, Ct);
			// Streaming으로 크기 제한을 적용합니다.
		Response.EnsureSuccessStatusCode();

		Uri FinalUri = Response.RequestMessage?.RequestUri ?? Target;
			// 리다이렉트를 따라간 뒤의 최종 주소입니다.
		if (!FinalUri.Host.Equals(Target.Host, StringComparison.OrdinalIgnoreCase))
			// 다른 호스트로 넘어갔으면 내용을 돌려주지 않습니다. Model이 새 주소로 다시 부르면 그 주소를 처음부터 검사합니다.
			throw new HttpRequestException($"The URL redirected to a different host: {FinalUri}. Call web_fetch again with this URL if you still need it.");

		string? ContentType = Response.Content.Headers.ContentType?.MediaType;

		bool bIsText = ContentType is null
			// 비텍스트 컨텐츠는 거부합니다.
					   || ContentType.StartsWith("text/", StringComparison.OrdinalIgnoreCase)
					   || ContentType.Contains("json", StringComparison.OrdinalIgnoreCase)
					   || ContentType.Contains("xml", StringComparison.OrdinalIgnoreCase);

		if (!bIsText)
			throw new HttpRequestException($"Non-text content type: {ContentType}");

		await using Stream Stream = await Response.Content.ReadAsStreamAsync(Ct);
			// 크기 제한을 적용하면서 읽습니다.
		using StreamReader Reader = new(Stream);
		char[] Buffer = new char[MaxResponseBytes];
		int TotalRead = 0;
		int Read;

		while (TotalRead < Buffer.Length &&
			   (Read = await Reader.ReadAsync(Buffer.AsMemory(TotalRead, Buffer.Length - TotalRead), Ct)) > 0)
		{
			TotalRead += Read;
		}

		string RawContent = new(Buffer, 0, TotalRead);

		if (ContentType is not null &&
			// text/html이면 Markdown으로 변환합니다.
			ContentType.Contains("html", StringComparison.OrdinalIgnoreCase))
		{
			return ConvertToMarkdown(RawContent);
		}

		return RawContent;
	}

	private static async Task<string?> CheckPublicHostAsync(Uri Target, CancellationToken Ct)
	{
		// 주소의 호스트가 인터넷의 공개 주소인지 확인합니다. 아니면 거절 사유를 돌려줍니다.
		// 이름이 여러 주소를 가리키면 하나라도 내부 주소일 때 거절합니다.

		IPAddress[] Addresses;
		try
		{
			Addresses = IPAddress.TryParse(Target.DnsSafeHost, out IPAddress? Literal)
				? [Literal]
				: await Dns.GetHostAddressesAsync(Target.DnsSafeHost, Ct);
		}
		catch (SocketException)
		{
			return $"Could not resolve host: {Target.Host}";
		}

		foreach (IPAddress Address in Addresses)
		{
			if (!IsPublicAddress(Address))
				return $"Blocked: {Target.Host} points to a local or private network address ({Address}).";
		}

		return null;
	}

	private static bool IsPublicAddress(IPAddress Address)
	{
		// 공개 주소인지 확인합니다.
		// 막는 주소: 내 PC(127.x, ::1), 사설망(10.x, 172.16~31.x, 192.168.x, fc00::/7),
		// 링크 로컬(169.254.x, fe80::/10. 클라우드의 메타데이터 서버 169.254.169.254가 여기 있다),
		// 공유 주소(100.64~127.x), 0.x, 멀티캐스트와 예약 주소(224.x 이상).

		if (Address.IsIPv4MappedToIPv6)
			// ::ffff:127.0.0.1처럼 IPv6 안에 담긴 IPv4 주소는 풀어서 봅니다.
			Address = Address.MapToIPv4();

		if (IPAddress.IsLoopback(Address))
			return false;

		if (Address.AddressFamily == AddressFamily.InterNetwork)
		{
			byte[] B = Address.GetAddressBytes();
			return !(B[0] == 0
				|| B[0] == 10
				|| (B[0] == 100 && B[1] >= 64 && B[1] <= 127)
				|| (B[0] == 169 && B[1] == 254)
				|| (B[0] == 172 && B[1] >= 16 && B[1] <= 31)
				|| (B[0] == 192 && B[1] == 168)
				|| B[0] >= 224);
		}

		return !(Address.IsIPv6LinkLocal || Address.IsIPv6SiteLocal || Address.IsIPv6UniqueLocal || Address.IsIPv6Multicast || Address.Equals(IPAddress.IPv6Any));
	}

	private static string ConvertToMarkdown(string Html)
	{
		// HTML을 Markdown으로 변환합니다.

		return MarkdownConverter.Convert(Html);
	}

	private static void SetCache(string Url, string Content)
	{
		// 컨텐츠를 캐시에 저장하고, 만료된 항목을 정리합니다.

		long SizeBytes = Content.Length * sizeof(char);
		CacheEntry Entry = new(Content, DateTime.UtcNow.Add(CacheTtl), SizeBytes);
		Cache[Url] = Entry;

		CleanExpired();
	}

	private static void CleanExpired()
	{
		// 만료된 캐시 항목을 제거하고, 총 크기가 제한을 초과하면 오래된 것부터 제거합니다.

		DateTime Now = DateTime.UtcNow;

		foreach (KeyValuePair<string, CacheEntry> Pair in Cache)
		{
			// 만료 항목 제거

			if (Pair.Value.ExpiresAt <= Now)
				Cache.TryRemove(Pair.Key, out _);
		}

		long TotalSize = 0;
			// 크기 제한 초과 시 오래된 것부터 제거
		foreach (CacheEntry Entry in Cache.Values)
			TotalSize += Entry.SizeBytes;

		if (TotalSize <= MaxCacheBytes)
			return;

		List<KeyValuePair<string, CacheEntry>> Sorted = [.. Cache.OrderBy(P => P.Value.ExpiresAt)];
		foreach (KeyValuePair<string, CacheEntry> Pair in Sorted)
		{
			if (TotalSize <= MaxCacheBytes)
				break;

			if (Cache.TryRemove(Pair.Key, out CacheEntry? Removed))
				TotalSize -= Removed.SizeBytes;
		}
	}

	private async Task<ToolResult> ApplyWithHelperAsync(string Content, string Prompt, string Url, CancellationToken Ct)
	{
		// 보조 Model을 사용하여 컨텐츠를 요약합니다.
		// 신뢰 도메인이고 100K자 이하이면 AI 요약을 건너뜁니다.

		bool bIsTrusted = IsTrustedDomain(Url);
			// 1. 신뢰 도메인 여부 확인

		bool bTruncated = Content.Length > MaxContentChars;
			// 2. 100K자 초과 시 자르기
		if (bTruncated)
			Content = Content[..MaxContentChars] + "\n\n[Content truncated due to length...]";

		if (bIsTrusted && !bTruncated)
			// 3. 신뢰 도메인 + 100K 이하면 원문 그대로 반환 (보조 Model 호출 생략)
			return ToolResult.Success($"Web page content:\n---\n{Content}\n---");

		string CopyrightGuidance = bIsTrusted
			// 4. 저작권 보호 Prompt 구성 (신뢰/비신뢰에 따라 다른 지침)
			? "Provide a concise response based on the content above. Include relevant details, code examples, and documentation excerpts as needed."
			: """
			  Provide a concise response based only on the content above. In your response:
			   - Enforce a strict 125-character maximum for quotes from any source document.
			   - Use quotation marks for exact language from articles; any language outside of the quotation should never be word-for-word the same.
			   - Never produce or reproduce exact song lyrics.
			  """;

		string UserPrompt = $"""
							 Web page content:
							 ---
							 {Content}
							 ---

							 {Prompt}

							 {CopyrightGuidance}
							 """;
			// 5. 페이지 내용 + 사용자 Prompt + 저작권 지침을 합쳐서 보조 Model에게 전달

		try
		{
			string ResultText = await Providers.HelperProvider.CompleteAsync(new ModelRequest
			{
				// 6. 보조 Model 호출로 요약 생성. 답의 글만 돌려받습니다.

				Model = Providers.HelperModel,
				MaxTokens = SummaryMaxTokens,
				Messages = [new MessageSpan { UserInput = UserPrompt }]
			}, Ct);

			return ToolResult.Success(ResultText);
		}
		catch (Exception Ex)
		{
			return ToolResult.Error($"AI summarization failed: {Ex.Message}");
		}
	}

	private static bool IsTrustedDomain(string Url)
	{
		// URL이 신뢰 도메인에 속하는지 확인합니다.

		if (!Uri.TryCreate(Url, UriKind.Absolute, out Uri? Parsed))
			return false;

		string Host = Parsed.Host;

		foreach (string Domain in TrustedDomains)
		{
			// 정확히 일치하거나 서브도메인 일치

			if (Host.Equals(Domain, StringComparison.OrdinalIgnoreCase) ||
				Host.EndsWith("." + Domain, StringComparison.OrdinalIgnoreCase))
				return true;
		}

		return false;
	}
}
