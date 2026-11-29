using System.Collections.Concurrent;

namespace MyAgent.Frontend.Realtime;

public sealed class ConnectionHub(ILogger<ConnectionHub> Log)
{
	// 지금 연결된 모든 기기를 들고 있는 Singleton입니다.
	// 설정처럼 모두가 함께 보는 상태가 바뀌면 여기서 모든 연결에 방송합니다.

	private readonly ConcurrentDictionary<Guid, ClientConnection> Connections = new();
		// 연결 Id → 연결입니다. 연결과 끊김이 여러 스레드에서 동시에 일어나므로 ConcurrentDictionary를 씁니다.

	public int Count => Connections.Count;

	public void Add(ClientConnection Connection)
	{
		Connections[Connection.Id] = Connection;
		Log.LogInformation("Client connected: {Remote} ({Count} total)", Connection.Remote, Connections.Count);
	}

	public void Remove(ClientConnection Connection)
	{
		Connections.TryRemove(Connection.Id, out _);
		Log.LogInformation("Client disconnected: {Remote} ({Count} total)", Connection.Remote, Connections.Count);
	}

	public Task BroadcastAsync(string Type, object? Data)
	{
		// 모든 연결에 같은 메시지를 보냅니다. 한 기기가 느려도 다른 기기를 기다리게 하지 않도록 동시에 보냅니다.

		return Task.WhenAll(Connections.Values.Select(C => C.SendAsync(Type, Data)));
	}
}
