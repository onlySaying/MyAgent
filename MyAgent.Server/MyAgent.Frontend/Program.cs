using MyAgent.Backend.Agent;
using MyAgent.Backend.Auth;
using MyAgent.Backend.Model;
using MyAgent.Backend.Model.Models.Claude;
using MyAgent.Backend.Prompt;
using MyAgent.Backend.Provider;
using MyAgent.Backend.Provider.Claude;
using MyAgent.Backend.Tool;
using MyAgent.Backend.Tool.Tools;
using MyAgent.Frontend.Realtime;

// 6장: 콘솔 프로그램을 웹 서버로 바꿉니다.
// 교재는 Blazor Server를 쓰지만, 여기서는 직접 설계한 WebSocket 프로토콜(/ws)만 열고
// 화면은 React(MyAgent.Web)가 맡습니다. 대화 루프는 7장에서 WebSocket 메시지로 옮깁니다.

WebApplicationBuilder Builder = WebApplication.CreateBuilder(args);
	// ── WebApplicationBuilder (서비스 등록 + 앱 설정을 담는 빌더) 생성 ──

Builder.WebHost.UseUrls("http://localhost:55558");
	// ── Kestrel (요청을 받아서 넘겨주는 서버 엔진) 포트 설정 ──
	// 지금은 이 PC에서만 접속합니다. iPad·iPhone을 붙일 때 Tailscale 주소로 넓힙니다.

Builder.Services.AddSingleton<AuthConfig>();
	// ── Auth Module ──

Builder.Services.AddSingleton<AgentSession>();
	// ── Agent Module (Session) ──

Builder.Services.AddSingleton<PromptBuilder>();
	// ── Prompt Module ──

Builder.Services.AddSingleton<IModelProvider, ClaudeProvider>();
	// ── Provider Module ──
Builder.Services.AddSingleton<ProviderRegistry>();

Builder.Services.AddSingleton<ToolRegistry>();
	// ── Tool Module ──
Builder.Services.AddSingleton<ToolExecutor>();
Builder.Services.AddHttpClient("WebFetch");

Builder.Services.AddSingleton<ModelRegistry>();
	// ── Model Module (Model Registry + 런타임 설정) ──
Builder.Services.AddSingleton<ModelSettings>();

Builder.Services.AddSingleton<ConnectionHub>();
	// ── Realtime Module (교재의 Blazor 대신) ──
Builder.Services.AddSingleton<MessageRouter>();

WebApplication App = Builder.Build();
	// 여기까지 서비스 등록 단계. Build() 이후는 Middleware/Routing 설정 단계입니다.

App.Services.GetRequiredService<ToolRegistry>().DiscoverTools(typeof(WebSearch).Assembly);
	// ── 어트리뷰트 기반 자동 스캔 ──
App.Services.GetRequiredService<ModelRegistry>().DiscoverModels(typeof(Opus55).Assembly);

App.Services.GetRequiredService<AuthConfig>().Load();
	// ── 설정 로드 (ModelSettings는 Model 스캔 뒤에 로드) ──
ModelSettings Settings = App.Services.GetRequiredService<ModelSettings>();
Settings.Load();

ConnectionHub Hub = App.Services.GetRequiredService<ConnectionHub>();
MessageRouter Router = App.Services.GetRequiredService<MessageRouter>();

Settings.OnChanged += () => _ = Hub.BroadcastAsync(MessageTypes.SettingsState, Router.CurrentSettings());
	// ── 서버 권위 상태 복제 ──
	// 어느 기기에서 설정을 바꾸든, 바뀐 상태를 연결된 모든 기기에 방송합니다.
	// (교재 6.8절의 OnChanged 이벤트를 화면 부품 대신 네트워크 방송이 구독합니다.)

App.UseWebSockets(new WebSocketOptions { KeepAliveInterval = TimeSpan.FromSeconds(30) });
	// ── WebSocket Middleware ──

App.UseDefaultFiles();
App.UseStaticFiles();
	// ── React 빌드 결과(wwwroot)를 내보냅니다. 개발 중에는 Vite 개발 서버를 씁니다. ──

App.Map("/ws", async (HttpContext Context) =>
{
	// ── 실시간 프로토콜 Endpoint ──

	if (!Context.WebSockets.IsWebSocketRequest)
	{
		Context.Response.StatusCode = StatusCodes.Status400BadRequest;
		return;
	}

	using System.Net.WebSockets.WebSocket Socket = await Context.WebSockets.AcceptWebSocketAsync();
	ClientConnection Client = new(Socket, Context.Connection.RemoteIpAddress?.ToString() ?? "?");
	Hub.Add(Client);

	try
	{
		await foreach (ClientMessage Message in Client.ReceiveAsync(Context.RequestAborted))
			await Router.HandleAsync(Client, Message, Context.RequestAborted);
	}
	finally
	{
		Hub.Remove(Client);
	}
});

App.MapGet("/health", () => Results.Ok(new { ok = true, clients = Hub.Count }));
	// ── 서버가 살아 있는지 확인하는 주소 ──

App.MapFallbackToFile("index.html");
	// ── React의 화면 주소(라우팅)는 모두 index.html로 ──

App.Run();
	// ── 서버 실행 - http://localhost:55558/ ──
