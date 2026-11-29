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
