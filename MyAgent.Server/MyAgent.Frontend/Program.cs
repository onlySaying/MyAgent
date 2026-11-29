using Anthropic;
using Anthropic.Models.Messages;
using Microsoft.Extensions.DependencyInjection;
using MyAgent.Backend.Auth;

ServiceCollection Services = new ServiceCollection();
Services.AddSingleton<AuthConfig>();

ServiceProvider Provider = Services.BuildServiceProvider();
AuthConfig Auth = Provider.GetRequiredService<AuthConfig>();

Auth.Load();

const string ClaudeKeyName = "claude_api_key";
	// 키 파일에서 Claude의 키가 든 칸의 이름입니다.

// 교재와 다른 부분: API Key를 입력받지 않는다.
// 나만 쓰는 프로그램이라 `ant auth login`으로 로그인한 정보를 쓰고,
// AuthConfig.json에 API Key가 있을 때만 그 키를 쓴다.
bool UseApiKey = Auth.HasKey(ClaudeKeyName) && Auth.GetKey(ClaudeKeyName)!.StartsWith("sk-ant-api");
Console.WriteLine(UseApiKey ? "[인증] AuthConfig.json의 API Key" : "[인증] ant 로그인");

AnthropicClient Client = UseApiKey
	? new AnthropicClient { ApiKey = Auth.GetKey(ClaudeKeyName)! }
		// 저장된 API Key로 클라이언트를 만든다
	: new AnthropicClient();
		// 교재와 다른 부분: 키가 없으면 인자 없이 만든다.
		// SDK가 `ant auth login`으로 저장된 로그인 정보를 찾아서 쓴다.
	// 3장부터는 ClaudeProvider가 만들어 들고 있습니다.

MessageCreateParams Parameters = new MessageCreateParams
{
	// 요청을 만든다: Model, 최대 출력 길이, 보낼 메시지

	Model = "claude-opus-5-5",
	MaxTokens = 1024,
	Messages = [new UserMessageParam { Content = "안녕하세요! 간단히 자기소개 해주세요." }]
		// SDK 13.x: Role을 지정하는 대신 역할별 타입(UserMessageParam)을 쓴다
};

Message Response = await Client.Messages.Create(Parameters);
	// 요청을 보내고 응답을 기다린다

foreach (ContentBlock Block in Response.Content)
{
	// 응답에서 Text Block만 꺼내 출력한다

	if (Block.TryPickText(out TextBlock? Text))
		Console.WriteLine(Text.Text);
}
