using System.Runtime.CompilerServices;
using Anthropic;
using Anthropic.Models.Messages;
using MyAgent.Backend.Auth;
using MyAgent.Backend.Chat;

namespace MyAgent.Backend.Provider.Claude;

public sealed class ClaudeProvider(AuthConfig Auth) : IModelProvider
{
	// Claude(Anthropic Messages API)를 부릅니다.
	// Claude SDK를 쓰는 코드는 이 폴더(Provider/Claude)에만 있습니다.

	private AnthropicClient? Client;
		// Claude SDK의 클라이언트입니다. 키가 바뀌면 새로 만듭니다.

	private string? ClientKey;
		// Client를 만들 때 쓴 키입니다. ant 로그인으로 만들었으면 null입니다.

	public ModelProvider Kind => ModelProvider.Claude;

	public string KeyName => "claude_api_key";

	public string KeyLabel => "Claude API Key";

	public string SmallModel => "claude-haiku-5-5";
		// 보조 호출(웹 검색, 페이지 요약)에 쓰는 작은 Model입니다.

	public bool UsesApiKey => Auth.GetKey(KeyName) is { } Key && Key.StartsWith("sk-ant-api");
		// 교재와 다른 부분: AuthConfig.json에 진짜 API Key가 있을 때만 키를 쓰고,
		// 없으면 `ant auth login`으로 저장된 로그인 정보를 씁니다.

	public string? CheckReady() => null;
		// 교재와 다른 부분: 키가 없어도 ant 로그인으로 부를 수 있으므로 늘 준비된 것으로 봅니다.
		// 로그인도 안 되어 있으면 첫 호출에서 SDK가 인증 오류를 냅니다.

	public async IAsyncEnumerable<ChatEvent> StreamAsync(ModelRequest Request, ModelTurn Turn, [EnumeratorCancellation] CancellationToken Ct = default)
	{
		// 요청을 Claude의 모양으로 바꿔 보내고, Streaming 이벤트를 읽어 ChatEvent로 흘려보냅니다.

		MessageCreateParams Parameters = ClaudeRequest.Build(Request);
		ClaudeStreamReader Reader = new();

		await foreach (RawMessageStreamEvent Event in GetClient().Messages.CreateStreaming(Parameters, Ct))
		{
			if (Reader.Process(Event) is { } Evt)
				yield return Evt;
		}

		Turn.Result = Reader.Complete();
	}

	public async Task<string> CompleteAsync(ModelRequest Request, CancellationToken Ct = default)
	{
		// 요청을 Claude의 모양으로 바꿔 한 번에 보내고, 답의 Text Block만 이어 붙여 돌려줍니다.

		Message Response = await GetClient().Messages.Create(ClaudeRequest.Build(Request), Ct);
		return string.Concat(Response.Content.Select(B => B.TryPickText(out TextBlock? Text) ? Text.Text : ""));
	}

	public async Task<IReadOnlyList<WebSearchResult>> SearchWebAsync(WebSearchRequest Request, CancellationToken Ct = default)
	{
		// Claude의 웹 검색 서버 Tool(web_search)을 붙여 Model을 한 번 부르고, 응답에서 검색 결과만 꺼냅니다.

		WebSearchTool20250305 SearchTool = new()
		{
			AllowedDomains = Request.AllowedDomains?.ToList(),
			BlockedDomains = Request.BlockedDomains?.ToList(),
			MaxUses = Request.MaxUses
		};

		Message Response = await GetClient().Messages.Create(new MessageCreateParams
		{
			Model = Request.Model,
			MaxTokens = 2048,
			System = new List<TextBlockParam> { new() { Text = Request.SystemPrompt } },
			Messages = [new UserMessageParam { Content = Request.Prompt }],
				// SDK 13.x: Role 대신 역할별 타입을 쓴다
			Tools = new List<ToolUnion> { SearchTool }
		}, Ct);

		List<WebSearchResult> Results = [];

		foreach (ContentBlock Block in Response.Content)
		{
			// 검색 결과 블록(web_search_tool_result)만 골라 한 겹씩 벗깁니다.

			if (!Block.TryPickWebSearchToolResult(out WebSearchToolResultBlock? SearchResult))
				continue;

			if (SearchResult.Content.TryPickWebSearchResultBlocks(out IReadOnlyList<WebSearchResultBlock>? Found))
				Results.AddRange(Found.Select(R => new WebSearchResult(R.Title, R.Url, R.PageAge)));
			else if (SearchResult.Content.TryPickError(out WebSearchToolResultError? Error))
				Results.Add(new WebSearchResult($"Search error: {Error.ErrorCode.Raw()}", "", null));
		}

		return Results;
	}

	private AnthropicClient GetClient()
	{
		// 지금 인증 방식으로 만든 클라이언트를 돌려줍니다. 키가 바뀌었으면 새로 만듭니다.

		string? Key = UsesApiKey ? Auth.GetKey(KeyName) : null;
		if (Client is null || ClientKey != Key)
		{
			Client = Key is not null
				? new AnthropicClient { ApiKey = Key }
				: new AnthropicClient();
					// 인자 없이 만들면 SDK가 ant 로그인 정보를 찾아 씁니다.
			ClientKey = Key;
		}

		return Client;
	}
}
