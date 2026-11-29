using Microsoft.Extensions.DependencyInjection;
using MyAgent.Backend.Agent;
using MyAgent.Backend.Auth;
using MyAgent.Backend.Chat;
using MyAgent.Backend.Conversation;
using MyAgent.Backend.Prompt;
using MyAgent.Backend.Provider;
using MyAgent.Backend.Provider.Claude;

ServiceCollection Services = new ServiceCollection();
Services.AddSingleton<AuthConfig>();
Services.AddSingleton<AgentSession>();
Services.AddSingleton<PromptBuilder>();
Services.AddSingleton<IModelProvider, ClaudeProvider>();
	// IModelProvider라는 약속은 ClaudeProvider가 지킨다고 등록한다

ServiceProvider Provider = Services.BuildServiceProvider();
AuthConfig Auth = Provider.GetRequiredService<AuthConfig>();
AgentSession AgentSession = Provider.GetRequiredService<AgentSession>();
PromptBuilder PromptBuilder = Provider.GetRequiredService<PromptBuilder>();
IModelProvider ModelApi = Provider.GetRequiredService<IModelProvider>();
	// Model을 부르는 쪽입니다. 지금은 Claude 하나뿐입니다.

Auth.Load();

if (ModelApi.CheckReady() is { } NotReady)
{
	Console.WriteLine(NotReady);
	return;
}

Console.WriteLine(ModelApi is ClaudeProvider { UsesApiKey: true } ? "[인증] API Key" : "[인증] ant 로그인");
Console.WriteLine("대화를 시작합니다. 끝내려면 exit를 입력하세요.");

while (true)
{
	// 대화 루프

	Console.Write("\n> ");
		// 사용자 입력 대기
	string? Input = Console.ReadLine();

	if (Input is null)
		break;
		// 입력이 끝났으면(Ctrl+Z, 파이프 종료) 루프를 끝낸다

	if (string.IsNullOrWhiteSpace(Input))
		continue;

	if (Input.Equals("exit", StringComparison.OrdinalIgnoreCase))
		break;

	MessageSpan CurrentMessageSpan = AgentSession.Conversation.AddMessageSpan(Input);
		// 대화 히스토리에 사용자 입력 추가

	ModelRequest Request = PromptBuilder.Build(AgentSession);
		// 요청 재료를 PromptBuilder가 만든다(System Prompt와 대화 전체)

	ModelTurn Turn = new();
		// Model을 부르고 글 조각을 출력합니다. 끝나면 결과가 Turn에 담깁니다.

	bool InThinking = false;
	await foreach (ChatEvent Evt in ModelApi.StreamAsync(Request, Turn))
	{
		switch (Evt)
		{
			case ChatEvent.Thinking Think:
				if (!InThinking) { Console.ForegroundColor = ConsoleColor.DarkGray; Console.Write("[생각] "); InThinking = true; }
				Console.Write(Think.Content);
				break;

			case ChatEvent.Assistant Reply:
				if (InThinking) { Console.ResetColor(); Console.WriteLine("\n"); InThinking = false; }
				Console.Write(Reply.Content);
				break;
		}
	}
	Console.ResetColor();

	switch (Turn.Result)
	{
		// 완료된 응답을 대화 히스토리에 저장

		case ModelTurnResult.EndSpan { CompletedSpan: { } AssistantSpan }:
		{
			CurrentMessageSpan.AssistantSpans.Add(AssistantSpan);
			break;
		}
	}

	Console.WriteLine();
}
