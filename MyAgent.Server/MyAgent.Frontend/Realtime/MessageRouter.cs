using System.Text.Json;
using MyAgent.Backend.Model;
using MyAgent.Backend.Provider;

namespace MyAgent.Frontend.Realtime;

public sealed class MessageRouter(ModelRegistry Models, ModelSettings Settings, ProviderRegistry Providers)
{
	// 클라이언트 메시지를 종류(type)에 따라 알맞은 백엔드 기능으로 보냅니다.
	// 교재의 Blazor 부품들이 하던 "버튼을 누르면 Singleton을 바꾼다"를 여기서 메시지 하나로 받습니다.

	public SettingsStateDto CurrentSettings() => SettingsMessages.BuildState(Models, Settings, Providers);

	public async Task HandleAsync(ClientConnection Client, ClientMessage Message, CancellationToken Ct)
	{
		switch (Message.Type)
		{
			case MessageTypes.Hello:
				// 처음 연결했거나 다시 연결했습니다. 서버가 아는 상태 전체를 보내 화면을 맞춥니다(재동기화).
				await Client.SendAsync(MessageTypes.Welcome, new { protocol = ProtocolJson.Version, server = "MyAgent" }, Message.Id, Ct);
				await Client.SendAsync(MessageTypes.SettingsState, CurrentSettings(), Message.Id, Ct);
				break;

			case MessageTypes.Ping:
				await Client.SendAsync(MessageTypes.Pong, new { utc = DateTime.UtcNow }, Message.Id, Ct);
				break;

			case MessageTypes.SettingsGet:
				await Client.SendAsync(MessageTypes.SettingsState, CurrentSettings(), Message.Id, Ct);
				break;

			case MessageTypes.SettingsSelectModel:
				if (GetString(Message, "modelId") is { } ModelId && Models.FindById(ModelId) is { } Model)
					Settings.Select(Model);
						// 바꾸고 나면 ModelSettings.OnChanged가 모든 연결에 새 상태를 방송합니다(Program.cs에서 구독).
				else
					await SendError(Client, Message, "Unknown modelId.", Ct);
				break;

			case MessageTypes.SettingsSetThinking:
				if (Message.Data is { } D && D.TryGetProperty("enabled", out JsonElement Enabled) && Enabled.ValueKind is JsonValueKind.True or JsonValueKind.False)
					Settings.bThinkingEnabled = Enabled.GetBoolean();
				else
					await SendError(Client, Message, "Expected { enabled: boolean }.", Ct);
				break;

			case MessageTypes.SettingsSetEffort:
				if (GetString(Message, "effort") is { } EffortText && Enum.TryParse(EffortText, true, out EffortLevel Level))
					Settings.Effort = Level;
						// 쓸 수 없는 단계를 보내도 ModelSettings가 쓸 수 있는 단계로 맞춥니다(서버 권위).
				else
					await SendError(Client, Message, "Unknown effort.", Ct);
				break;

			default:
				await SendError(Client, Message, $"Unknown message type: {Message.Type}", Ct);
				break;
		}
	}

	private static string? GetString(ClientMessage Message, string Name) =>
		Message.Data is { ValueKind: JsonValueKind.Object } D && D.TryGetProperty(Name, out JsonElement V) && V.ValueKind == JsonValueKind.String
			? V.GetString()
			: null;

	private static Task SendError(ClientConnection Client, ClientMessage Message, string Text, CancellationToken Ct) =>
		Client.SendAsync(MessageTypes.Error, new { message = Text }, Message.Id, Ct);
}
