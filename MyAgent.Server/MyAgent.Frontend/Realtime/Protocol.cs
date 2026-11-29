using System.Text.Json;
using System.Text.Json.Serialization;

namespace MyAgent.Frontend.Realtime;

// ── MyAgent 실시간 프로토콜 v1 ──
// 교재의 Blazor(SignalR) 대신 직접 설계한 WebSocket 프로토콜입니다.
// React 웹앱과 나중의 Unity 클라이언트가 같은 프로토콜을 씁니다.
//
// 모든 메시지는 JSON 텍스트 프레임 하나이고, 모양은 같습니다.
//   클라이언트 → 서버: { "type": "...", "id": 7,   "data": { ... } }
//   서버 → 클라이언트: { "type": "...", "seq": 42, "replyTo": 7, "data": { ... } }
//
// - id      : 클라이언트가 요청마다 붙이는 번호입니다. 서버는 그 요청에 대한 답에 replyTo로 돌려줍니다.
// - seq     : 서버가 연결마다 1부터 하나씩 올리며 붙이는 번호입니다.
//             클라이언트는 번호가 건너뛰면 놓친 메시지가 있다는 것을 알고 상태를 다시 요청합니다.
// - replyTo : 어떤 요청에 대한 답인지입니다. 서버가 먼저 보내는 알림(방송)은 비어 있습니다.
//
// 서버 권위(server-authoritative): 설정 같은 상태는 서버만 바꿉니다.
// 클라이언트는 "바꿔 달라"고 요청하고, 서버가 바꾼 뒤 연결된 모든 기기에 새 상태를 방송합니다.

public static class MessageTypes
{
	// 메시지 종류 이름입니다. 클라이언트(TypeScript)의 protocol.ts와 똑같이 맞춥니다.

	// 연결
	public const string Hello = "hello";
		// C→S: 연결 직후 첫 메시지. 서버는 Welcome과 현재 상태 전체로 답합니다(재접속 시 재동기화).
	public const string Welcome = "welcome";
		// S→C: 프로토콜 버전과 서버 정보입니다.
	public const string Ping = "ping";
		// C→S: 하트비트입니다. 연결이 살아 있는지 확인합니다.
	public const string Pong = "pong";
		// S→C: Ping에 대한 답입니다.
	public const string Error = "error";
		// S→C: 요청을 처리하지 못했습니다.

	// 설정
	public const string SettingsGet = "settings.get";
		// C→S: 설정 상태를 다시 보내 달라.
	public const string SettingsState = "settings.state";
		// S→C: 설정 상태 전체입니다. 누군가 설정을 바꾸면 모든 연결에 방송합니다.
	public const string SettingsSelectModel = "settings.selectModel";
		// C→S: { modelId }
	public const string SettingsSetThinking = "settings.setThinking";
		// C→S: { enabled }
	public const string SettingsSetEffort = "settings.setEffort";
		// C→S: { effort }  ("low" | "medium" | "high" | "extrahigh" | "max")
}

public sealed record ClientMessage(
	// 클라이언트가 보내는 메시지입니다.
	[property: JsonPropertyName("type")] string Type,
	[property: JsonPropertyName("id")] long? Id,
	[property: JsonPropertyName("data")] JsonElement? Data);

public sealed record ServerMessage(
	// 서버가 보내는 메시지입니다. Seq는 보내기 직전에 ClientConnection이 채웁니다.
	[property: JsonPropertyName("type")] string Type,
	[property: JsonPropertyName("seq")] long Seq,
	[property: JsonPropertyName("replyTo")] long? ReplyTo,
	[property: JsonPropertyName("data")] object? Data);

public static class ProtocolJson
{
	// 프로토콜 전체에서 쓰는 JSON 옵션입니다. C# 속성 이름(PascalCase)을 camelCase로 바꿔 보냅니다.

	public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
	{
		DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
	};

	public const int Version = 1;
		// 프로토콜 버전입니다. 호환되지 않게 바꾸면 올립니다.
}
