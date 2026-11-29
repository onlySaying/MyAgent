using System.Net.WebSockets;
using System.Text;
using System.Text.Json;

namespace MyAgent.Frontend.Realtime;

public sealed class ClientConnection(WebSocket Socket, string RemoteAddress)
{
	// WebSocket 연결 하나입니다. 기기 하나(브라우저 탭, iPad, Unity)가 연결 하나입니다.
	// 보내기는 여러 곳(요청 처리, 방송)에서 동시에 일어날 수 있으므로 SemaphoreSlim으로 한 번에 하나씩만 보냅니다.

	private readonly SemaphoreSlim SendLock = new(1, 1);
		// WebSocket은 동시에 두 메시지를 보낼 수 없습니다. 보내기를 줄 세웁니다.

	private long NextSeq;
		// 이 연결에 보낸 메시지 번호입니다. 1부터 올라갑니다.

	public Guid Id { get; } = Guid.NewGuid();
		// 연결을 구별하는 이름입니다.

	public string Remote { get; } = RemoteAddress;
		// 접속한 기기의 주소입니다(로그용).

	public DateTime LastSeenUtc { get; private set; } = DateTime.UtcNow;
		// 마지막으로 메시지를 받은 시각입니다. 하트비트가 끊긴 연결을 정리할 때 씁니다.

	public bool IsOpen => Socket.State == WebSocketState.Open;

	public async Task SendAsync(string Type, object? Data, long? ReplyTo = null, CancellationToken Ct = default)
	{
		// 메시지 하나를 보냅니다. 번호(seq)는 실제로 보내는 순서대로 붙도록 잠금 안에서 매깁니다.

		if (!IsOpen)
			return;

		await SendLock.WaitAsync(Ct);
		try
		{
			ServerMessage Message = new(Type, ++NextSeq, ReplyTo, Data);
			byte[] Bytes = JsonSerializer.SerializeToUtf8Bytes(Message, ProtocolJson.Options);
			await Socket.SendAsync(Bytes, WebSocketMessageType.Text, endOfMessage: true, Ct);
		}
		catch (WebSocketException)
		{
			// 보내는 도중 끊겼습니다. 받는 루프가 연결을 정리합니다.
		}
		finally
		{
			SendLock.Release();
		}
	}

	public async IAsyncEnumerable<ClientMessage> ReceiveAsync([System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken Ct = default)
	{
		// 메시지를 하나씩 받습니다. 한 메시지가 여러 프레임으로 나뉘어 올 수 있어 끝 표시가 올 때까지 모읍니다.

		byte[] Buffer = new byte[16 * 1024];
		using MemoryStream Collected = new();

		while (IsOpen && !Ct.IsCancellationRequested)
		{
			WebSocketReceiveResult Result;
			try
			{
				Result = await Socket.ReceiveAsync(Buffer, Ct);
			}
			catch (Exception Ex) when (Ex is WebSocketException or OperationCanceledException)
			{
				yield break;
			}

			if (Result.MessageType == WebSocketMessageType.Close)
			{
				await CloseAsync();
				yield break;
			}

			Collected.Write(Buffer, 0, Result.Count);
			if (!Result.EndOfMessage)
				continue;

			LastSeenUtc = DateTime.UtcNow;
			string Json = Encoding.UTF8.GetString(Collected.GetBuffer(), 0, (int)Collected.Length);
			Collected.SetLength(0);

			ClientMessage? Message = null;
			try
			{
				Message = JsonSerializer.Deserialize<ClientMessage>(Json, ProtocolJson.Options);
			}
			catch (JsonException)
			{
				// 형식이 틀린 메시지는 버리고 오류를 알립니다.
			}

			if (Message is null || string.IsNullOrWhiteSpace(Message.Type))
			{
				await SendAsync(MessageTypes.Error, new { message = "Malformed message." }, Ct: Ct);
				continue;
			}

			yield return Message;
		}
	}

	public async Task CloseAsync()
	{
		// 연결을 닫습니다. 이미 닫혔으면 아무것도 하지 않습니다.

		if (Socket.State is WebSocketState.Open or WebSocketState.CloseReceived)
		{
			try { await Socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "bye", CancellationToken.None); }
			catch (WebSocketException) { }
		}
	}
}
