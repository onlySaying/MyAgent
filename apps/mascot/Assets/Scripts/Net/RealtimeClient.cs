using System;
using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using UnityEngine;

// 노이·시안 서버와의 WebSocket 연결입니다. 웹 화면의 realtime-client.ts와 같은 규칙을 C#으로 옮겼습니다.
//   - 연결되면 hello. 마지막으로 받은 eventId가 있으면 같이 보내 놓친 것만 받는다(실시간 동기화 A단계)
//   - 20초마다 ping, 끊기면 0.5초 → 1초 → 2초 … 최대 10초 간격으로 다시 붙는다
//   - 받는 일은 백그라운드 스레드에서 하고, 메시지는 큐에 넣는다. Unity 오브젝트는 메인 스레드에서만 만질 수 있어서
//     Update()에서 큐를 비우며 OnMessage를 부른다
public sealed class RealtimeClient : IDisposable
{
    readonly Uri url;
    readonly string deviceId;
    readonly ConcurrentQueue<JObject> inbox = new();
    readonly CancellationTokenSource stop = new();
    ClientWebSocket socket;
    string lastEventId;
    int nextId;
    float lastPing;

    public event Action<JObject> OnMessage;
    public bool Connected => socket?.State == WebSocketState.Open;

    public RealtimeClient(string url, string deviceId)
    {
        this.url = new Uri(url);
        this.deviceId = deviceId;
        _ = Task.Run(Loop);
    }

    async Task Loop()
    {
        var retry = 0;
        while (!stop.IsCancellationRequested)
        {
            try
            {
                socket = new ClientWebSocket();
                await socket.ConnectAsync(url, stop.Token);
                retry = 0;
                var hello = new JObject
                {
                    ["client"] = "mascot", // 서버는 이게 붙어 있을 때만 표정을 판정한다
                    ["deviceId"] = deviceId,
                    ["deviceName"] = "마스코트",
                    ["deviceKind"] = "other",
                };
                if (lastEventId != null) hello["lastEventId"] = lastEventId;
                await Send("hello", hello);
                await Receive();
            }
            catch (Exception e) when (!stop.IsCancellationRequested)
            {
                Debug.Log($"[Mascot] 연결 끊김: {e.Message}");
            }
            if (stop.IsCancellationRequested) break;
            var delay = Math.Min(10_000, 500 * (1 << Math.Min(retry++, 5)));
            try { await Task.Delay(delay, stop.Token); } catch { break; }
        }
    }

    async Task Receive()
    {
        var buf = new byte[64 * 1024];
        var sb = new StringBuilder();
        while (socket.State == WebSocketState.Open && !stop.IsCancellationRequested)
        {
            var r = await socket.ReceiveAsync(new ArraySegment<byte>(buf), stop.Token);
            if (r.MessageType == WebSocketMessageType.Close) return;
            sb.Append(Encoding.UTF8.GetString(buf, 0, r.Count));
            if (!r.EndOfMessage) continue;
            try
            {
                var m = JObject.Parse(sb.ToString());
                if (m["eventId"] is JToken id) lastEventId = (string)id;
                inbox.Enqueue(m);
            }
            catch { /* 모양이 틀린 메시지는 버린다 */ }
            sb.Clear();
        }
    }

    public void Post(string type, JObject data = null)
    {
        // 메인 스레드에서 서버로 보낸다(쓰다듬기 등). 끊겨 있으면 버린다
        if (Connected) _ = Send(type, data);
    }

    Task Send(string type, JObject data = null)
    {
        var env = new JObject { ["type"] = type, ["id"] = Interlocked.Increment(ref nextId) };
        if (data != null) env["data"] = data;
        var bytes = Encoding.UTF8.GetBytes(env.ToString(Newtonsoft.Json.Formatting.None));
        return socket.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, stop.Token);
    }

    // 메인 스레드에서 매 프레임 부른다
    public void Pump()
    {
        while (inbox.TryDequeue(out var m)) OnMessage?.Invoke(m);
        if (Connected && Time.realtimeSinceStartup - lastPing > 20f)
        {
            lastPing = Time.realtimeSinceStartup;
            _ = Send("ping");
        }
    }

    public void Dispose()
    {
        stop.Cancel();
        try { socket?.Abort(); } catch { }
    }
}
