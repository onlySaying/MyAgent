using Microsoft.Extensions.DependencyInjection;
using MyAgent.Backend.Agent;
using MyAgent.Backend.Auth;
using MyAgent.Backend.Chat;
using MyAgent.Backend.Conversation;
using MyAgent.Backend.Prompt;
using MyAgent.Backend.Provider;
using MyAgent.Backend.Provider.Claude;
using MyAgent.Backend.Tool;
using MyAgent.Backend.Tool.Tools;
using Block = MyAgent.Backend.Core.Block;

ServiceCollection Services = new ServiceCollection();

Services.AddSingleton<AuthConfig>();
	// ── Auth Module ──

Services.AddSingleton<AgentSession>();
	// ── Agent Module (Session) ──

Services.AddSingleton<PromptBuilder>();
	// ── Prompt Module ──

Services.AddSingleton<IModelProvider, ClaudeProvider>();
	// ── Provider Module ──
Services.AddSingleton<ProviderRegistry>();

Services.AddSingleton<ToolRegistry>();
	// ── Tool Module ──
Services.AddSingleton<ToolExecutor>();
Services.AddHttpClient("WebFetch");

ServiceProvider Provider = Services.BuildServiceProvider();
AuthConfig Auth = Provider.GetRequiredService<AuthConfig>();
AgentSession AgentSession = Provider.GetRequiredService<AgentSession>();
PromptBuilder PromptBuilder = Provider.GetRequiredService<PromptBuilder>();
ToolExecutor ToolExecutor = Provider.GetRequiredService<ToolExecutor>();
IModelProvider ModelApi = Provider.GetRequiredService<ProviderRegistry>().Main;
	// 대화를 맡는 Provider입니다. 지금은 Claude 하나뿐입니다.

Provider.GetRequiredService<ToolRegistry>().DiscoverTools(typeof(WebSearch).Assembly);
	// Backend 어셈블리에서 [AgentTool] 클래스를 찾아 등록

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

	bool bContinue = true;
		// Agentic Loop: Tool 실행이 필요하면 Model을 반복 호출
	while (bContinue)
	{
		ModelRequest Request = PromptBuilder.Build(AgentSession);
			// Model 호출 하나의 재료(System Prompt, Tool 정의, 대화 전체)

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
				bContinue = false;
				break;
			}

			case ModelTurnResult.ExecuteTools { CompletedSpan: { } AssistantSpan, ToolCalls: { } ToolCalls }:
			{
				CurrentMessageSpan.AssistantSpans.Add(AssistantSpan);

				foreach (Block.ToolUse ToolCall in ToolCalls)
				{
					// Tool 실행

					await foreach (ChatEvent Evt in ToolExecutor.ExecuteAsync(ToolCall, AssistantSpan, AgentSession))
					{
						Console.ForegroundColor = ConsoleColor.Cyan;
						if (Evt is ChatEvent.ToolStart Start)
							Console.WriteLine($"\n-- {Start.Name} : {Start.Input} Tool Call(Tool Use) --");
						else if (Evt is ChatEvent.ToolEnd End)
							Console.WriteLine($"-- {End.Name} 결과: {End.Result.Length}자 --");
						Console.ResetColor();
					}
				}

				break;
					// Tool Result를 포함하여 다음 Model 호출로 이어감
			}

			case ModelTurnResult.Continue { CompletedSpan: { } AssistantSpan }:
			{
				CurrentMessageSpan.AssistantSpans.Add(AssistantSpan);

				break;
					// 일시 중지된 응답을 이어서 생성
			}

			default:
				bContinue = false;
				break;
				// 결과가 없으면(스트림이 끊긴 경우 등) 무한 반복하지 않도록 멈춘다
		}
	}

	Console.WriteLine();
}
