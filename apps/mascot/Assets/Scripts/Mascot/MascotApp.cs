using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.IO;
using Newtonsoft.Json.Linq;
using UnityEngine;

// 바탕화면 마스코트 본체입니다. 장면(Scene)에 아무것도 놓지 않고 코드로 다 만든다(명령줄로 빌드하려고).
//   - 노이·시안이 각자 바탕화면을 돌아다닌다(Body): 작업 표시줄·창 윗변에 서고, 걷고, 노이는 가끔 순간이동
//   - 마우스: 잡아서 끌기·던지기, 세게 흔들면 어지러워함, 머리를 문지르면 좋아함, 짧게 클릭 = 콕 찌르기, 더블클릭 = 찌르기 + 대화창, 누른 채 끌기 = 들어 올리기
//   - 우클릭 메뉴: 채팅 열기 / 여기로 와 / 순간이동 / 집중 모드 / 포모도로 / 끄기
//   - 서버의 답 조각은 머리 위 말풍선에, 표정은 chat.expression으로
//   - 전체화면 앱(게임·영상·화면 공유) 앞에서는 숨는다
public sealed partial class MascotApp : MonoBehaviour
{
    [Serializable] class Config { public string server = "ws://127.0.0.1:55558/ws"; public string web = "http://localhost:55558/"; public string stt = "http://127.0.0.1:9881"; public float scale = 0.5f; }

    class Bubble { public string text = ""; public float until; public bool streaming; public bool fromChat; public string sub = ""; public float subUntil; } // sub: 지금 목소리로 나오는 문장(자막)

    Config config;
    Camera cam;
    readonly Dictionary<string, Body> bodies = new();
    readonly Dictionary<string, (string agent, string pose)> activeWork = new();
    readonly Dictionary<string, Bubble> bubbles = new() { ["noi"] = new Bubble(), ["sian"] = new Bubble() };
    RealtimeClient client;

    // 마우스
    bool wasLeft, wasRight;
    Body dragging, lastClicked;
    Body pressed;            // 왼쪽 버튼을 누른 캐릭터(아직 들지 않음: 짧게 떼면 콕 찌르기)
    float lastClickAt = -10f;
    Vector2 lastCursor;
    // ── 상호작용(쓰다듬기 표시·콕 찌르기·커서 반응·졸기) ──
    readonly List<(Vector2 gui, float t0, string text, Color color)> floaters = new(); // 떠오르는 하트·글자
    Body hoverHead;                 // 지금 머리 위에 커서(쓰다듬기 손 표시)
    float nextHeart;
    Vector2 downCursor; float downAt; // 콕 찌르기: 짧게 누르고 거의 안 움직였으면
    float pokeAt = -10f; // 마지막으로 콕 찌르기 대사를 물어본 시각
    readonly Dictionary<string, float> nearSince = new(), lastWave = new(), lastApproach = new();
    float nextSisterGlance;
    bool asleep;                    // 자리 비움(입력 없음 5분) → 둘 다 꾸벅
    [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint cbSize; public uint dwTime; }
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput li);
    static float IdleSeconds()
    {
        var li = new LastInput { cbSize = (uint)Marshal.SizeOf<LastInput>() };
        return GetLastInputInfo(ref li) ? unchecked((uint)Environment.TickCount - li.dwTime) / 1000f : 0f;
    }
    float petMeter, petCooldown;
    float grabbedAt;
    // 메뉴
    bool menuOpen;
    Rect menuRect;
    Body menuTarget;
    // 집중 모드·포모도로
    bool focus;
    float pomodoroEnd = -1f;
    bool pomodoroWork;
    const float WorkMin = 25f, BreakMin = 5f;

    GUIStyle textStyle, nameStyle, hintStyle, menuStyle, inputStyle, logStyle, chatTextStyle, micStyle, micOnStyle;
    Texture2D bubbleTex, menuTex, mineTex, theirsTex;

    [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
    static void Boot() => new GameObject("Mascot").AddComponent<MascotApp>();

    void Start()
    {
        Application.runInBackground = true;
        Application.targetFrameRate = 60; // 36fps dance and 28fps walk need enough display ticks
        QualitySettings.vSyncCount = 0;
        TransparentWindow.Init();
        fileDrop = new MascotFileDrop(TransparentWindow.Hwnd);
        config = LoadConfig();

        cam = new GameObject("Camera").AddComponent<Camera>();
        cam.orthographic = true;
        cam.clearFlags = CameraClearFlags.SolidColor;
        cam.backgroundColor = new Color(0, 0, 0, 0); // 알파 0 = 투명(빌드에서 DWM이 뒤를 비춘다)
        cam.allowHDR = false;  // HDR·MSAA 버퍼를 거치면 알파가 사라져 투명 창이 검게 나온다
        cam.allowMSAA = false;
        cam.transform.position = new Vector3(0, 0, -10);
        cam.orthographicSize = Screen.height / 200f;

        Connect();
        StartCoroutine(Spawn());
    }

    System.Collections.IEnumerator Spawn()
    {
        // 창을 모든 모니터 크기로 키운 뒤, Unity가 바뀐 화면 크기를 반영할 때까지 기다렸다가 캐릭터를 만든다.
        // 기다리지 않으면 옛 크기로 좌표를 계산해 캐릭터가 엉뚱한 모니터나 모니터 사이 빈 곳에 떨어졌다
        for (var i = 0; i < 60 && TransparentWindow.Active && (Screen.width != TransparentWindow.Width || Screen.height != TransparentWindow.Height); i++)
            yield return null;
        cam.orthographicSize = Screen.height / 200f;
        Desktop.Refresh(TransparentWindow.Hwnd, force: true);
        var main = Desktop.MainFloor(); // 주 모니터 오른쪽 아래에서 시작
        bodies["noi"] = Body.Create("noi", new Vector2(main.x2 - 4.2f, main.y), config.scale, 10);
        bodies["sian"] = Body.Create("sian", new Vector2(main.x2 - 1.8f, main.y), config.scale, 0);
        TransparentWindow.OnDisplaysChanged += () => StartCoroutine(Relocate());
        foreach (var b in bodies.Values)
        {
            var body = b;
            body.OnReaction += r => React(body, r);
        }
        LoadLines();
        nextIdle = Time.time + UnityEngine.Random.Range(90f, 180f);
        yield return new WaitForSeconds(2.5f); // 내려앉은 뒤 인사(서버 연결도 이때쯤 끝난다)
        React(bodies["noi"], "greet");
    }

    System.Collections.IEnumerator Relocate()
    {
        // 모니터를 꽂거나 뺐다(싱글 ↔ 듀얼).
        // 1) 지금 위치를 실제 화면 좌표로 기억한다. 월드 좌표는 창 가운데 기준이라, 창 크기가 바뀌면 그대로 두어도 화면 위치가 튄다
        var desk = new Dictionary<Body, Vector2>();
        foreach (var b in bodies.Values)
            desk[b] = new Vector2(b.Feet.x * 100f + TransparentWindow.PrevWidth / 2f + TransparentWindow.PrevOriginX,
                                  TransparentWindow.PrevHeight / 2f - b.Feet.y * 100f + TransparentWindow.PrevOriginY);
        // 2) Unity가 새 창 크기를 반영할 때까지 기다린다(시작할 때와 같은 이유)
        for (var i = 0; i < 60 && (Screen.width != TransparentWindow.Width || Screen.height != TransparentWindow.Height); i++) yield return null;
        cam.orthographicSize = Screen.height / 200f;
        Desktop.Refresh(TransparentWindow.Hwnd, force: true);
        // 3) 새 좌표로 옮기고, 사라진 모니터에 있던 캐릭터는 남은 화면으로. 둘이 같은 끝으로 몰리면 겹치니 간격을 둔다
        var placed = new List<float>();
        foreach (var b in bodies.Values)
        {
            var w = Desktop.ScreenPxToWorld(desk[b].x, desk[b].y);
            b.transform.position = w;
            var x = Desktop.ClampToMonitors(w.x, 1.5f);
            var moved = Mathf.Abs(x - w.x) > 0.01f;
            var gap = b.Look.Width * 0.8f;
            for (var tries = 0; tries < 6 && placed.Exists(p => Mathf.Abs(p - x) < gap); tries++)
                x = Desktop.ClampToMonitors(x + (x > 0 ? -gap : gap), 1.5f); // 화면 안쪽으로 한 칸씩
            placed.Add(x);
            if (moved || Mathf.Abs(x - w.x) > 0.01f) b.TeleportTo(new Vector2(x, Desktop.FloorAt(x) + 0.02f));
            else b.Fall();
        }
    }

    void Connect()
    {
        var deviceId = PlayerPrefs.GetString("deviceId", "");
        if (deviceId.Length == 0)
        {
            deviceId = "mascot-" + Guid.NewGuid().ToString("N").Substring(0, 12);
            try { PlayerPrefs.SetString("deviceId", deviceId); }
            catch (PlayerPrefsException)
            {
                Debug.LogWarning("[Mascot] Could not persist device ID; using it for this session.");
            }
        }
        client = new RealtimeClient(config.server, deviceId);
        client.OnMessage += Handle;
        voice = gameObject.AddComponent<VoicePlayer>();
        voice.Init(config.web);
        ears = gameObject.AddComponent<VoiceInput>();
        ears.Init(config.stt, voice);
        ears.Heard += OnHeard;
        ears.Speaking += on => { if (on && hearing) { hearUntil = Time.time + 15f; chatActiveAt = Time.time; chatNotice = "듣고 있어요"; } };
        if (WakeOn) ears.StartListening();
        // 목소리가 문장을 틀 때마다 그 문장을 말풍선에 자막처럼(답 글은 먼저 다 와도, 말은 문장마다 늦게 나온다 → 말하는 것과 글을 맞춘다)
        voice.Started += (id, text, len) =>
        {
            if (string.IsNullOrEmpty(text) || !bubbles.TryGetValue(id, out var b)) return;
            b.sub = text;
            b.subUntil = Time.time + len + 0.6f;
            b.fromChat = true;
        };
    }

    VoicePlayer voice; // 노이·시안 목소리(서버의 GPT-SoVITS가 만든 wav)

    bool Ready => bodies.Count == 2;

    Config LoadConfig()
    {
        var path = Path.Combine(Application.streamingAssetsPath, "mascot.json");
        try { return File.Exists(path) ? JsonUtility.FromJson<Config>(File.ReadAllText(path)) : new Config(); }
        catch { return new Config(); }
    }

    // ── 서버 ──

    void Handle(JObject m)
    {
        var type = (string)m["type"];
        var d = m["data"] as JObject;
        switch (type)
        {
            case "chat.history": LoadHistory(d); break;
            case "chat.userMessage": // 주인님이 새로 말했다 → 지난 말풍선 정리
                voice?.BeginTurn((string)d?["id"]);
                foreach (var b in bubbles.Values) { b.text = ""; b.until = 0; b.streaming = false; }
                Log("나", (string)d?["text"] ?? "");
                break;
            case "chat.delta":
                voice?.TrackMessage((string)d?["messageId"]);
                if ((string)d?["kind"] != "text") break;
                if (bubbles.TryGetValue((string)d["agentId"] ?? "", out var bub))
                {
                    if (!bub.streaming) { bub.text = ""; bub.streaming = true; bub.fromChat = true; }
                    bub.text += (string)d["text"];
                    var sid = (string)d["agentId"];
                    streamingText[sid] = (streamingText.TryGetValue(sid, out var st) ? st : "") + (string)d["text"];
                    bub.until = float.MaxValue;
                    if (bodies.TryGetValue((string)d["agentId"], out var body)) body.Look.Talk();
                }
                break;
            case "chat.turnEnd":
                if (streamingText.TryGetValue((string)d?["agentId"] ?? "", out var said)) { Log((string)d["agentId"], said); streamingText.Remove((string)d["agentId"]); }
                if (bubbles.TryGetValue((string)d?["agentId"] ?? "", out var done) && done.streaming)
                {
                    done.streaming = false;
                    done.until = Time.time + Mathf.Clamp(4f + done.text.Length / 15f, 4f, 14f); // 긴 말은 오래
                }
                break;
            case "mascot.alert": Alert(d); break;
            case "chat.tool": TrackWork(d); break;
            case "chat.status":
                if ((bool?)d?["busy"] == false) activeWork.Clear();
                break;
            case "team.task":
                if (bodies.TryGetValue("sian", out var teammate))
                    teammate.PlayTouchReaction("type", 1.2f);
                break;
            case "mascot.say": OnSay(d); break;
            case "permission.request": OnPermission(d); break;
            case "permission.resolved": if (perm != null && (string)d?["toolUseId"] == (string)perm["toolUseId"]) perm = null; break;
            case "chat.audio": // 답의 한 문장 목소리. PC에서 보낸 말이고 마스코트가 틀 차례일 때만(웹 화면과 겹치지 않게)
                if ((string)d?["audience"] == "mascot") { voice?.Enqueue((string)d["agentId"], (string)d["url"], (string)d["text"], (string)d["messageId"]); lastChatAudioAt = Time.time; }
                break;
            case "mascot.audio": // 방금 물어본 한마디의 목소리. 기다리다 지쳐 글을 버린 대사면 목소리도 버린다(글 없이 목소리만 나오지 않게)
                {
                    var key = (string)d?["agentId"] + "|" + (string)d?["event"];
                    if (!focus && shownAt.TryGetValue(key, out var t0) && Time.time - t0 < 60f) voice?.Enqueue((string)d?["agentId"], (string)d?["url"], (string)d?["text"]); // 글을 같이 → 목소리가 나올 때 그 대사를 말풍선에
                }
                break;
            case "mascot.action": // 대화 답의 동작 표시(〔춤〕〔달리기〕 등) → 그 캐릭터가 그 동작을(대화와 캐릭터를 잇는다)
                if (bodies.TryGetValue((string)d?["agentId"] ?? "", out var actor))
                {
                    var act = (string)d["action"];
                    var secs = act switch { "dance" => Character.DanceSeconds, "run" => 2.5f, "jump" => 1.2f, "type" => 3.5f, "read_note" => 3.5f, _ => 0f };
                    if (secs > 0) actor.PlayTouchReaction(act, secs);
                }
                break;
            case "mascot.affinity":
                if (bodies.TryGetValue((string)d?["agentId"] ?? "", out var af)) Floater(af, "호감도 ♥+", new Color(1f, 0.55f, 0.75f));
                if ((bool?)d?["leveledUp"] == true && bodies.TryGetValue((string)d["agentId"] ?? "", out var lv))
                {
                    var level = (int)d["level"];
                    lv.Look.SetExpression(lv.Look.Id == "noi" ? "flustered" : "proud");
                    Say(lv.Look.Id, lv.Look.Id == "noi" ? $"어… 주인님이랑 좀 더 친해진 것 같아요. ({level}단계)" : $"…나쁘지 않네. ({level}단계)", 5f);
                }
                break;
            case "chat.expression":
                if (bodies.TryGetValue((string)d?["agentId"] ?? "", out var who)) who.Look.SetExpression((string)d["expression"]);
                break;
        }
    }

    // ── 매 프레임 ──

    void Update()
    {
        if (!Ready) return; // 캐릭터를 만들기 전(화면 크기 맞추는 중)
        client?.Pump();
        HearTick();
        TransparentWindow.CheckDisplays(); // 모니터 구성이 바뀌었으면 창을 다시 맞춘다(2초마다 확인)
        cam.orthographicSize = Screen.height / 200f; // 창 크기가 실행 직후 화면 전체로 바뀐다
        Desktop.Refresh(TransparentWindow.Hwnd);
        var hide = Desktop.FullscreenAppInFront; // 게임·영상·화면 공유 중이면 숨는다
        foreach (var b in bodies.Values) { b.Look.SetSuppressed(hide); b.Quiet = mailOpen || focus || asleep || (chatOpen && b == chatTarget); } // 말 거는 동안 그 캐릭터는 제자리에
        if (hide) { TransparentWindow.SetClickThrough(true); menuOpen = false; if (chatOpen) CloseChat(); wasLeft = wasRight = false; return; }
        TakeDroppedMail();
        HandleMouse();
        var speaking = voice?.Speaking;
        var mouthOpen = voice != null && voice.SampleMouth();
        if (client == null || !client.Connected) activeWork.Clear();
        foreach (var b in bodies.Values)
        {
            b.Look.VoiceActive = speaking == b.Look.Id;
            b.Look.MouthOpen = b.Look.VoiceActive && mouthOpen;
            if (b.Look.VoiceActive) b.Look.Talk();
            b.WorkPose = null;
        }
        foreach (var work in activeWork.Values)
            if (bodies.TryGetValue(work.agent, out var worker) && worker.WorkPose != "read_note")
                worker.WorkPose = work.pose;
        MailPoses();
        Pomodoro();
        IdleExpressions();
        Sleepiness();
        if (!asleep) { SisterGlance(); Chatter(); }
    }

    void HandleMouse()
    {
        var screen = TransparentWindow.CursorScreen();
        var cursor = (Vector2)cam.ScreenToWorldPoint(new Vector3(screen.x, screen.y, 10));
        var guiPos = new Vector2(screen.x, Screen.height - screen.y);
        Body over = null;
        foreach (var b in bodies.Values) if (b.HitTest(cursor)) over = b;
        if (mailOpen && mailRect.Contains(guiPos)) {
            TransparentWindow.SetClickThrough(false);
            wasLeft=TransparentWindow.LeftDown(); wasRight=TransparentWindow.RightDown();
            pressed=null;
            return;
        }
        var overMenu = menuOpen && menuRect.Contains(guiPos);
        var overChat = chatOpen && chatRect.Contains(guiPos);
        TransparentWindow.SetClickThrough(over == null && dragging == null && pressed == null && !overMenu && !overChat); // 캐릭터·메뉴·입력창 밖은 뒤 창으로

        var left = TransparentWindow.LeftDown();
        var right = TransparentWindow.RightDown();

        if (menuOpen && left && !wasLeft && !overMenu) menuOpen = false; // 메뉴 밖을 누르면 닫는다
        if (chatOpen && left && !wasLeft && !overChat && over == null) CloseChat(); // 입력창 밖을 누르면 닫는다

        // 왼쪽 버튼: 짧게 클릭 = 콕 찌르기, 더블클릭 = 콕 찌르기 + 대화창(말 걸기), 누른 채 끌기 = 들어 올리기
        // 전에는 누르자마자 들어 올려서 클릭만 해도 캐릭터가 들썩였다
        if (left && !wasLeft && over != null && !overMenu && !overChat)
        {
            if (over == lastClicked && Time.time - lastClickAt < 0.35f) OpenChat(over); // 더블클릭: 찌르기와 함께 대화창
            lastClicked = over;
            lastClickAt = Time.time;
            downCursor = cursor; downAt = Time.time;
            pressed = over;
        }
        if (pressed != null && left && dragging == null && ((cursor - downCursor).magnitude > 0.15f || Time.time - downAt > 0.35f))
        {
            dragging = pressed;
            dragging.BeginDrag(cursor);
            dragging.Look.SetExpression("surprised");
            grabbedAt = Time.time; // 잠깐 들고 있으면 "들렸다"고 말한다
        }
        if (pressed != null && !left && dragging == null)
        {
            // 짧은 클릭 = 콕 찌르기(표시는 매번, 대사는 2.5초에 한 번까지: 연달아 찌르면 대사가 쏟아졌다)
            var what = downCursor.y > pressed.Feet.y + pressed.Look.Height * 0.62f ? "poke_head" : "poke_body";
            pressed.PlayTouchReaction(what, 0.42f);
            Floater(pressed, what == "poke_head" ? "콕!" : "꾹!", new Color(1f, 0.9f, 0.4f));
            if (Time.time - pokeAt > 2.5f) { pokeAt = Time.time; React(pressed, what); }
            else pressed.Look.SetExpression(what == "poke_head" ? "sulky" : "flustered");
        }
        if (!left) pressed = null;
        if (dragging != null && left)
        {
            dragging.DragTo(cursor, Time.deltaTime);
            if (grabbedAt > 0 && Time.time - grabbedAt > 0.6f) { grabbedAt = 0; React(dragging, "grab"); }
        }
        if (!left) grabbedAt = 0;
        if (dragging != null && !left) { dragging.EndDrag(); dragging = null; }

        if (right && !wasRight && over != null)
        {
            menuOpen = true;
            menuTarget = over;
            menuRect = new Rect(Mathf.Min(guiPos.x, Screen.width - 190), Mathf.Min(guiPos.y, Screen.height - 230), 180, 0); // 높이는 그릴 때 정한다
        }

        // 쓰다듬기: 누르지 않고 머리 위에서 커서를 좌우로 문지르면
        petCooldown -= Time.deltaTime;
        petMeter = Mathf.Max(0, petMeter - Time.deltaTime * 1.5f);
        var previousHead = hoverHead;
        hoverHead = !left && dragging == null && over != null && over.OverHead(cursor) ? over : null;
        if (hoverHead != previousHead) petMeter = 0f;
        if (hoverHead != null && hoverHead == previousHead)
        {
            var rub = Mathf.Abs(cursor.x - lastCursor.x);
            petMeter += rub;
            if (rub >= 0.012f) hoverHead.PlayTouchReaction("pet", 0.38f, restart: false);
            if (rub > 0.02f && Time.time > nextHeart) { nextHeart = Time.time + 0.22f; Floater(hoverHead, "♥", new Color(1f, 0.45f, 0.65f)); }
        }
        if (petMeter > 2.2f && petCooldown <= 0 && hoverHead != null)
        {
            petMeter = 0;
            petCooldown = 4f;
            for (var i = 0; i < 5; i++) Floater(hoverHead, "♥", new Color(1f, 0.4f, 0.6f), i * 0.08f);
            React(hoverHead, "pet");
            client.Post("mascot.pet", new JObject { ["agentId"] = hoverHead.Look.Id }); // 호감도 +2
        }
        if (dragging == null && !asleep) CursorNear(cursor);
        lastCursor = cursor;

        wasLeft = left;
        wasRight = right;
    }

    // ── 반응(서버를 거치지 않는 짧은 말) ──

    // 대사: 서버(Haiku)가 그 순간에 맞게 만든다(mascot.react → mascot.say). 서버가 꺼져 있거나 답이 늦으면
    // StreamingAssets/lines.json의 대사로 대신한다(같은 말이 연달아 나오지 않게)
    readonly Dictionary<string, string[]> lines = new();
    readonly List<string[]> duets = new();
    readonly Dictionary<string, string> lastLine = new();
    readonly Dictionary<string, (string what, float at)> waiting = new(); // 서버 답을 기다리는 중(캐릭터별)
    readonly Dictionary<string, float> shownAt = new(); // 화면에 띄운 대사(캐릭터|사건 → 시각). 목소리는 띄운 대사에만 튼다
    readonly Dictionary<string, float> lastAsk = new();
    readonly Queue<(string id, string text, string face, float at)> queued = new(); // 두 번째 줄(받아치기)은 조금 뒤에
    const float AskTimeout = 4f; // 이 안에 서버 답이 없으면 대사 파일로(Haiku 답은 보통 1~2초, 길면 4초)
    float nextIdle;

    void LoadLines()
    {
        var path = Path.Combine(Application.streamingAssetsPath, "lines.json");
        try
        {
            if (!File.Exists(path)) return;
            var j = JObject.Parse(File.ReadAllText(path));
            foreach (var p in j)
            {
                if (p.Key == "duet" && p.Value is JArray ds) { foreach (var d in ds) duets.Add(d.ToObject<string[]>()); continue; }
                if (p.Value is JArray arr) lines[p.Key] = arr.ToObject<string[]>();
            }
        }
        catch (Exception e) { Debug.LogWarning($"[Mascot] lines.json을 못 읽음: {e.Message}"); }
    }

    string Pick(string key)
    {
        if (!lines.TryGetValue(key, out var pool) || pool.Length == 0) return null;
        lastLine.TryGetValue(key, out var prev);
        string line;
        var tries = 0;
        do line = pool[UnityEngine.Random.Range(0, pool.Length)]; while (line == prev && pool.Length > 1 && ++tries < 8);
        lastLine[key] = line;
        return line;
    }

    static string TimeKey()
    {
        var h = DateTime.Now.Hour;
        return h >= 5 && h < 11 ? "morning" : h < 17 ? "afternoon" : h < 22 ? "evening" : "night";
    }

    // 일이 생기자마자 바꾸는 얼굴(서버의 AI 대사가 오면 그 대사의 표정으로 다시 바뀐다. 대사 파일로 말할 때도 이 얼굴).
    // 서버 expression-guide.ts의 EVENT_FACES 첫 번째와 맞춘다. 예전엔 어지러울 때 절망 얼굴(shocked)이었고,
    // 벽 타기·순간이동처럼 목록에 없는 일은 전에 짓던 얼굴이 그대로 남아 상황과 어긋났다
    static readonly Dictionary<string, string> Faces = new()
    {
        ["noi.pet"] = "happy", ["sian.pet"] = "flustered",
        ["noi.poke_head"] = "surprised", ["sian.poke_head"] = "sulky",
        ["noi.poke_body"] = "flustered", ["sian.poke_body"] = "flustered",
        ["noi.wave"] = "happy", ["sian.wave"] = "neutral",
        ["noi.wake"] = "neutral", ["sian.wake"] = "neutral",
        ["noi.grab"] = "surprised", ["sian.grab"] = "surprised",
        ["noi.dizzy"] = "worried", ["sian.dizzy"] = "sulky",
        ["noi.thrown"] = "surprised", ["sian.thrown"] = "surprised",
        ["noi.landed"] = "worried", ["sian.landed"] = "neutral",
        ["noi.climb"] = "proud", ["sian.climb"] = "neutral",
        ["noi.hang"] = "happy", ["sian.hang"] = "neutral",
        ["noi.teleport"] = "mischief", ["sian.teleport"] = "neutral",
        ["noi.greet"] = "happy", ["sian.greet"] = "neutral",
        ["noi.idle"] = "neutral", ["sian.idle"] = "neutral",
        ["noi.fell"] = "flustered", ["sian.fell"] = "neutral", // 스스로 떨어짐(주인님 탓 아님)
        ["noi.banter"] = "happy", ["sian.banter"] = "neutral",
    };

    void React(Body b, string what)
    {
        var id = b.Look.Id;
        var key = $"{id}.{what}";
        if (Faces.TryGetValue(key, out var face)) b.Look.SetExpression(face);
        if (what == "dizzy") b.Plop(1.8f); // 내려놓으면 잠깐 털썩 주저앉아 있다
        if (focus || bubbles[id].streaming) return; // 집중 모드거나 서버 답을 말하는 중이면 끼어들지 않는다
        // 혼자 하는 행동(벽 타기·떨어짐·순간이동·혼잣말)은 목소리가 아직 앞 대사를 읽는 중이면 건너뛴다.
        // 대사가 목소리보다 자주 생겨 목소리가 밀리고, 말풍선의 새 대사와 목소리의 옛 대사가 어긋났다. 주인님이 한 일(잡기·쓰다듬기·인사)은 그대로
        // 시안은 말수가 적은 캐릭터: 혼자 하는 행동(벽 타기·매달리기·떨어짐·순간이동·혼잣말·커서 알아채기)은 3번 중 1번만 말한다(표정은 위에서 이미 바뀜)
        if (id == "sian" && what is "climb" or "hang" or "fell" or "teleport" or "idle" or "wave" && UnityEngine.Random.value > 0.35f) return;
        // 대화창이 열려 있으면 혼자 하는 행동의 대사는 멈춘다(대화 답 사이에 끼어들지 않게)
        if (chatOpen && what is "climb" or "hang" or "fell" or "teleport" or "idle" or "banter") return;
        if (voice != null && voice.Busy && what is not ("grab" or "pet" or "greet" or "thrown" or "dizzy" or "landed" or "poke_head" or "poke_body" or "wave" or "wake")) return;
        // 서버에 물어본다. 방금 물어봤으면(던지기 → 착지처럼 연달아) 기다리지 않고 바로 대사 파일로
        if (client != null && client.Connected && Time.time - lastAsk.GetValueOrDefault(id, -10f) > 3f)
        {
            lastAsk[id] = Time.time;
            waiting[id] = (what, Time.time);
            client.Post("mascot.react", new JObject { ["agentId"] = id, ["event"] = what, ["pose"] = Poses() });
            return;
        }
        Fallback(id, what);
    }

    // 두 캐릭터의 지금 자세(서버가 대사를 실제 위치에 맞게 쓰도록). 바닥에 있는데 "천장에 매달려"라고 하던 것
    JObject Poses()
    {
        var o = new JObject();
        foreach (var kv in bodies) o[kv.Key] = PoseOf(kv.Value);
        return o;
    }

    static string PoseOf(Body b) => b.Now switch
    {
        Body.State.Climb => "wall",
        Body.State.Hang => "hang",
        Body.State.Drag => "held",
        Body.State.Fall => "air",
        Body.State.Teleport => "teleport",
        _ => "floor",
    };

    static bool StillFits(Body b, string evt) => evt switch
    {
        "climb" => b.Now == Body.State.Climb,
        "hang" => b.Now == Body.State.Hang,
        "grab" => b.Now == Body.State.Drag,
        _ => true,
    };

    // 서버 답이 없을 때: 대사 파일에서
    void Fallback(string id, string what)
    {
        if ((what == "banter" || (what == "idle" && UnityEngine.Random.value < 0.3f)) && duets.Count > 0)
        {
            var d = duets[UnityEngine.Random.Range(0, duets.Count)];
            Say("noi", d[0], 4f);
            if (d.Length > 1) queued.Enqueue(("sian", d[1], null, Time.time + 1.8f));
            return;
        }
        string line;
        if (what == "greet") line = Pick($"{id}.{TimeKey()}") ?? Pick($"{id}.idle");                                       // 시간대 인사
        else if (what == "idle") line = (UnityEngine.Random.value < 0.3f ? Pick($"{id}.{TimeKey()}") : null) ?? Pick($"{id}.idle"); // 가끔 시간대 말
        else line = Pick($"{id}.{what}");
        if (line != null) Say(id, line, Mathf.Clamp(2.5f + line.Length / 12f, 2.8f, 7f));
    }

    // 서버가 만든 한마디(mascot.say). 두 번째 줄이 있으면 조금 뒤에 자매가 받아친다
    void OnSay(JObject d)
    {
        if (d?["lines"] is not JArray arr) return;
        if (arr.Count == 0)
        {
            // 서버가 이번에는 만들지 않는다고 했다(너무 잦다). 기다리지 않고, 가끔만 대사 파일의 말을 한다(나머지는 표정만)
            var quiet = (string)d["agentId"];
            if (quiet == null || !waiting.TryGetValue(quiet, out var skipped)) return;
            waiting.Remove(quiet);
            var mine = skipped.what is "grab" or "pet" or "thrown" or "dizzy" or "landed" or "poke_head" or "poke_body";
            if (bodies.TryGetValue(quiet, out var qb) && StillFits(qb, skipped.what) && UnityEngine.Random.value < (mine ? 0.7f : 0.25f)) Fallback(quiet, skipped.what);
            return;
        }
        // 기다리다 지쳐 이미 대사 파일로 말했으면 늦게 온 답은 버린다(두 번 말하지 않게)
        var asker = (string)arr.First?["agentId"];
        var evt = (string)d["event"];
        if (asker == null || !waiting.TryGetValue(asker, out var w) || w.what != evt)
        {
            // 받아치기(두 번째 줄)는 자매가 먼저 나올 수도 있다. 물어본 캐릭터 기준으로 다시 찾는다
            asker = null;
            foreach (var kv in waiting) if (kv.Value.what == evt) asker = kv.Key;
            if (asker == null) return;
        }
        waiting.Remove(asker);
        // 대사가 도착했을 때 이미 자세가 바뀌었으면(벽 타기 대사인데 벌써 내려옴) 띄우지 않는다
        if (bodies.TryGetValue(asker, out var ab) && !StillFits(ab, evt)) return;
        foreach (var l in arr) shownAt[(string)l["agentId"] + "|" + evt] = Time.time;
        // 만담(banter)은 3~4줄. 앞 줄을 다 읽을 시간만큼 기다렸다가 다음 줄(목소리도 앞 줄이 끝나야 나온다)
        var at = Time.time;
        string prev = null;
        foreach (var l in arr)
        {
            var id = (string)l["agentId"];
            if (id == null || !bubbles.ContainsKey(id)) continue;
            var text = (string)l["text"] ?? "";
            var face = (string)l["expression"];
            if (prev == null) ShowLine(id, text, face);
            else queued.Enqueue((id, text, face, at));
            prev = text;
            at += Mathf.Clamp(1.6f + text.Length / 8f, 2.2f, 5.5f);
        }
    }

    void ShowLine(string id, string text, string face)
    {
        if (bubbles[id].streaming || focus) return;
        if (face != null && bodies.TryGetValue(id, out var b)) b.Look.SetExpression(face);
        Say(id, text, Mathf.Clamp(2.5f + text.Length / 12f, 2.8f, 7f));
    }

    // 매 프레임: 늦은 답은 대사 파일로, 줄 서 있는 두 번째 줄, 가끔 혼잣말
    void Chatter()
    {
        foreach (var id in new List<string>(waiting.Keys))
        {
            // 만담·혼잣말은 급하지 않고 3~4줄을 만들어 4초를 자주 넘겼다(글은 버려지고 목소리만 나옴) → 오래 기다린다
            var limit = waiting[id].what is "banter" or "idle" ? 12f : AskTimeout;
            if (Time.time - waiting[id].at > limit) { var w = waiting[id]; waiting.Remove(id); if (StillFits(bodies[id], w.what)) Fallback(id, w.what); }
        }
        while (queued.Count > 0 && Time.time >= queued.Peek().at) { var q = queued.Dequeue(); ShowLine(q.id, q.text, q.face); }
        if (Time.time < nextIdle) return;
        nextIdle = Time.time + UnityEngine.Random.Range(150f, 360f); // 2.5~6분에 한 번
        if (focus || chatOpen) return;
        foreach (var bub in bubbles.Values) if (bub.streaming || Time.time < bub.until) return; // 누가 말하는 중이면 다음에
        var who = UnityEngine.Random.value < 0.6f ? bodies["noi"] : bodies["sian"]; // 노이가 더 수다스럽다
        // 절반은 둘이 주고받는 만담, 절반은 혼잣말
        React(who, UnityEngine.Random.value < 0.5f ? "banter" : "idle");
    }

    void TrackWork(JObject data)
    {
        var id = (string)data?["toolUseId"];
        var actor = (string)data?["agentId"];
        if (string.IsNullOrEmpty(id)) return;
        if ((string)data["phase"] != "start") { activeWork.Remove(id); return; }
        if (string.IsNullOrEmpty(actor) || !bodies.ContainsKey(actor)) return;
        var tool = (string)data["name"];
        activeWork[id] = (actor, tool == "mail" ? "read_note" : "type");
    }

    void Alert(JObject d)
    {
        // 일정·할 일 알림: 노이가 바닥으로 내려와 30초 동안 뛰어다니며 알리고, 띵동 소리. 집중 모드여도 알린다
        var title = (string)d?["title"] ?? "";
        var soon = (string)d?["when"] == "soon";
        var minutes = (int?)d?["minutes"] ?? 0;
        var noi = bodies["noi"];
        var cursor = TransparentWindow.CursorScreen();
        var target = cam.ScreenToWorldPoint(new Vector3(cursor.x, cursor.y, 10f));
        noi.Alarm(8f, target.x);
        noi.Look.SetExpression(soon ? "surprised" : "shocked");
        Say("noi", soon ? $"주인님! {minutes}분 뒤에 '{title}'이에요!" : $"'{title}' 시간이에요! 지금이요, 지금!", 30f);
        Say("sian", soon ? "준비해." : "지금이야, 주인님.", 8f);
        Chime(soon ? 2 : 4);
    }

    AudioSource audioSource;

    void Chime(int times)
    {
        // 소리 파일 없이 코드로 만든 두 음(띵-동)
        if (audioSource == null)
        {
            if (FindAnyObjectByType<AudioListener>() == null) cam.gameObject.AddComponent<AudioListener>();
            audioSource = cam.gameObject.AddComponent<AudioSource>();
        }
        const int rate = 44100;
        var note = rate * 0.22f;
        var len = (int)(note * 2 * times + rate * 0.1f * times);
        var data = new float[len];
        for (var t = 0; t < times; t++)
            for (var n = 0; n < 2; n++)
            {
                var freq = n == 0 ? 880f : 660f;
                var start = (int)(t * (note * 2 + rate * 0.1f) + n * note);
                for (var i = 0; i < note && start + i < len; i++)
                {
                    var env = Mathf.Exp(-4f * i / note); // 점점 작아지게(종소리처럼)
                    data[start + i] = Mathf.Sin(2 * Mathf.PI * freq * i / rate) * 0.35f * env;
                }
            }
        var clip = AudioClip.Create("chime", len, 1, rate, false);
        clip.SetData(data, 0);
        audioSource.PlayOneShot(clip);
    }

    void Say(string id, string text, float seconds = 4f)
    {
        var bub = bubbles[id];
        bub.streaming = false;
        bub.fromChat = false; // 마스코트 혼잣말·반응은 대화창이 열려 있어도 머리 위에
        bub.text = text;
        bub.until = Time.time + seconds;
    }

    // ── 집중 모드·포모도로 ──

    void Pomodoro()
    {
        if (pomodoroEnd < 0 || Time.time < pomodoroEnd) return;
        pomodoroWork = !pomodoroWork;
        pomodoroEnd = Time.time + (pomodoroWork ? WorkMin : BreakMin) * 60f;
        focus = pomodoroWork;
        if (pomodoroWork) Say("sian", "쉬는 시간 끝. 다시 25분.");
        else { Say("noi", "5분 휴식이에요! 스트레칭하세요, 저 보고 있어요."); bodies["noi"].Look.SetExpression("happy"); }
    }

    // 떠오르는 하트·글자(머리 위에서 위로 올라가며 사라진다)
    void Floater(Body b, string text, Color color, float delay = 0f)
    {
        var p = cam.WorldToScreenPoint(b.Look.HeadTop);
        var gui = new Vector2(p.x + UnityEngine.Random.Range(-28f, 28f), Screen.height - p.y + 6);
        floaters.Add((gui, Time.time + delay, text, color));
    }

    // 커서가 가까이 오면: 쳐다보고, 처음 다가왔을 때 손 흔들기 대사(1분 반에 한 번). 노이는 근처에 오래 있으면 다가온다
    void CursorNear(Vector2 cursor)
    {
        foreach (var b in bodies.Values)
        {
            var id = b.Look.Id;
            var center = b.Feet + new Vector2(0, b.Look.Height * 0.5f);
            var d = (cursor - center).magnitude;
            if (d < 2.2f) b.LookAt(cursor.x);
            if (d < 1.6f && !b.HitTest(cursor))
            {
                if (!nearSince.ContainsKey(id)) nearSince[id] = Time.time;
                if (Time.time - nearSince[id] > 0.8f && Time.time - lastWave.GetValueOrDefault(id, -999f) > 90f)
                {
                    lastWave[id] = Time.time;
                    Floater(b, id == "noi" ? "(손 흔들흔들)" : "(힐끗)", new Color(0.85f, 0.9f, 1f));
                    React(b, "wave");
                }
            }
            else if (d > 2.4f) nearSince.Remove(id);
            // 노이: 커서가 조금 떨어진 곳에 머물면 가끔 그쪽으로 걸어온다(1분에 한 번)
            if (id == "noi" && d > 2.5f && d < 6f && (cursor - lastCursor).magnitude < 0.02f && b.Now == Body.State.Idle
                && Time.time - lastApproach.GetValueOrDefault(id, -999f) > 60f && UnityEngine.Random.value < 0.004f)
            {
                lastApproach[id] = Time.time;
                b.Approach(cursor.x, 6f);
            }
        }
    }

    // 자리 비움: 키보드·마우스 입력이 5분 없으면 둘 다 꾸벅꾸벅(제자리, 졸린 얼굴, Zzz). 돌아오면 깨서 인사
    void SisterGlance()
    {
        if (focus || chatOpen || menuOpen || Time.time < nextSisterGlance) return;
        if (!bodies.TryGetValue("noi", out var noi) || !bodies.TryGetValue("sian", out var sian)) return;
        if (!noi.CanGlance || !sian.CanGlance) return;
        var gap = sian.Feet - noi.Feet;
        if (Mathf.Abs(gap.y) > 0.35f || Mathf.Abs(gap.x) < 0.55f || Mathf.Abs(gap.x) > 3.2f) return;
        nextSisterGlance = Time.time + 35f;
        noi.Look.Face(gap.x > 0f ? 1 : -1);
        sian.Look.Face(gap.x > 0f ? -1 : 1);
        noi.PlayTouchReaction("glance", 0.85f);
        sian.PlayTouchReaction("glance", 0.85f);
    }

    void Sleepiness()
    {
        var idle = IdleSeconds();
        if (!asleep && idle > 300f && !focus && !chatOpen)
        {
            asleep = true;
            foreach (var b in bodies.Values) b.Look.SetExpression("sleepy");
        }
        else if (asleep && idle < 1.5f)
        {
            asleep = false;
            foreach (var b in bodies.Values)
            {
                b.Look.SetExpression("neutral");
                b.PlayTouchReaction("wake", 0.52f);
            }
            React(bodies["noi"], "wake");
        }
        if (asleep) foreach (var b in bodies.Values) if (b.Look.Expression != "sleepy") b.Look.SetExpression("sleepy");
    }

    void IdleExpressions()
    {
        var hour = DateTime.Now.Hour;
        var lateNight = hour >= 2 && hour < 5;
        foreach (var b in bodies.Values)
        {
            var c = b.Look;
            if (c.IsTalking || bubbles[c.Id].streaming || b.Now == Body.State.Drag) continue;
            var idle = Time.time - c.LastExpressionAt;
            if (lateNight && idle > 60f && c.Expression != "sleepy") c.SetExpression("sleepy"); // 새벽엔 졸리다
            else if (!lateNight && c.Expression != "neutral" && idle > 20f) c.SetExpression("neutral"); // 한동안 조용하면 기본 얼굴
        }
    }

    // ── 그리기(말풍선·메뉴) ──

    void OnGUI()
    {
        if (textStyle == null) MakeStyles();
        if (!Ready || Desktop.FullscreenAppInFront) return;
        var drawn = new List<Rect>(); // 둘이 가까이 있으면 말풍선이 겹친다 → 나중 것을 위로 올린다
        foreach (var (id, b) in bubbles)
        {
            var useSub = !string.IsNullOrEmpty(b.sub) && Time.time < b.subUntil; // 목소리로 말하는 중이면 그 문장을 띄운다
            // 목소리가 나올 답이면 글 전체를 먼저 띄우지 않는다(글이 다 뜬 뒤 목소리가 같은 문장을 자막으로 다시 띄워 대화를 두 번 하는 것처럼 보였다).
            // 전체 글은 대화창에 있다. 목소리가 안 오면(목소리 서버 꺼짐 등) 기다림이 끝난 뒤 글을 보여 준다
            if (!useSub && b.fromChat && WaitingVoice()) continue;
            if (!useSub && (string.IsNullOrEmpty(b.text) || Time.time > b.until)) continue;
            // 대화 답도 머리 위에(대화창이 열려 있어도). 전에는 대화창 안에만 보여서, 대화 중에 머리 위엔 혼자 노는 대사만 떴다
            var body = bodies[id];
            if (body.Now == Body.State.Teleport) continue;
            var p = cam.WorldToScreenPoint(body.Look.HeadTop);
            var shown = useSub ? b.sub : b.text.Length > 320 ? "…" + b.text.Substring(b.text.Length - 320) : b.text; // 긴 답은 끝부분(지금 말하는 곳)
            var content = new GUIContent(shown);
            var width = Mathf.Clamp(textStyle.CalcSize(content).x + 28, 160f, 380f); // 짧은 말은 좁게, 긴 말은 넓게
            var height = textStyle.CalcHeight(content, width - 24) + 32;
            var rect = new Rect(Mathf.Clamp(p.x - width / 2, 4, Screen.width - width - 4), Mathf.Max(4, Screen.height - p.y - height - 4), width, height);
            // 몸 그림(SD)의 얼굴은 하나뿐이라, 지금 표정은 말풍선 왼쪽의 얼굴 그림으로 보여 준다
            var portrait = body.Look.Portrait;
            var face = portrait != null ? 64f : 0f;
            if (portrait != null)
            {
                height = Mathf.Max(height, face + 8);
                rect = new Rect(Mathf.Clamp(p.x - (width + face) / 2, 4, Screen.width - width - face - 4), Mathf.Max(4, Screen.height - p.y - height - 4), width + face, height);
            }
            foreach (var other in drawn)
                if (rect.Overlaps(other)) rect.y = other.y - rect.height - 6;
            rect.y = Mathf.Max(4, rect.y);
            drawn.Add(rect);
            GUI.DrawTexture(rect, bubbleTex);
            if (portrait != null) // 상반신 그림에서 얼굴 부분만(위쪽 가운데)
                GUI.DrawTextureWithTexCoords(new Rect(rect.x + 4, rect.y + 4, face, face), portrait, new Rect(0.22f, 0.42f, 0.56f, 0.56f));
            var tx = rect.x + 12 + face;
            nameStyle.normal.textColor = id == "noi" ? new Color(1f, 0.55f, 0.75f) : new Color(0.45f, 0.85f, 1f);
            GUI.Label(new Rect(tx, rect.y + 6, width - 24, 18), id == "noi" ? "노이" : "시안", nameStyle);
            GUI.Label(new Rect(tx, rect.y + 24, width - 24, height - 28), content, textStyle);
        }

        // 떠오르는 하트·글자
        for (var i = floaters.Count - 1; i >= 0; i--)
        {
            var (gui, t0, text, color) = floaters[i];
            var age = Time.time - t0;
            if (age < 0) continue;
            if (age > 1.4f) { floaters.RemoveAt(i); continue; }
            var c = color; c.a = 1f - age / 1.4f;
            var oldColor = hintStyle.normal.textColor; var oldSize = hintStyle.fontSize;
            hintStyle.normal.textColor = c; hintStyle.fontSize = text == "♥" ? 22 : 15;
            GUI.Label(new Rect(gui.x - 80, gui.y - 26 - age * 55f, 160, 30), text, hintStyle);
            hintStyle.normal.textColor = oldColor; hintStyle.fontSize = oldSize;
        }
        // 머리 위에 커서: 쓰다듬을 수 있다는 표시
        if (hoverHead != null && !chatOpen)
        {
            var mp = TransparentWindow.CursorScreen();
            GUI.Label(new Rect(mp.x + 14, Screen.height - mp.y - 6, 160, 24), "머리를 문질러서 쓰다듬기", hintStyle);
        }
        // 졸 때 Zzz
        if (asleep)
            foreach (var b in bodies.Values)
            {
                var hp = cam.WorldToScreenPoint(b.Look.HeadTop);
                var bob = Mathf.Sin(Time.time * 2f + (b.Look.Id == "noi" ? 0 : 1.5f)) * 4f;
                GUI.Label(new Rect(hp.x - 10, Screen.height - hp.y - 30 + bob, 80, 26), "Zzz…", hintStyle);
            }

        if (pomodoroEnd > 0)
        {
            var left = Mathf.Max(0, pomodoroEnd - Time.time);
            var anchor = cam.WorldToScreenPoint(bodies["sian"].Feet);
            GUI.Label(new Rect(anchor.x - 80, Screen.height - anchor.y + 2, 160, 20), $"{(pomodoroWork ? "집중" : "휴식")} {(int)(left / 60)}:{(int)(left % 60):00}", hintStyle);
        }
        if (client != null && !client.Connected)
        {
            var anchor = cam.WorldToScreenPoint(bodies["noi"].Feet);
            GUI.Label(new Rect(anchor.x - 160, Screen.height - anchor.y + 2, 320, 20), "노이·시안 서버에 연결하는 중…", hintStyle);
        }
        if (menuOpen) DrawMenu();
        if (chatOpen) DrawChat();
        DrawMail();
    }

    // ── 말 걸기(마스코트에서 바로 대화) ──
    // 웹 화면을 열지 않고 캐릭터 머리 옆에 뜨는 대화창에서 주고받는다. 웹 채팅과 같은 대화방(chat.send)이다.
    //   - 위치: 캐릭터 머리 옆(화면 왼쪽 절반에 있으면 오른쪽에, 오른쪽 절반이면 왼쪽에). 예전엔 발 아래(작업 표시줄 쪽)에 떠서 보기 힘들었다
    //   - 안: 최근 대화(말풍선 모양)와 지금 흐르는 답. 대화창이 열려 있는 동안 답은 머리 위 말풍선 대신 여기 나온다(같은 말이 두 번 보이지 않게)
    //   - 받는 사람: 위쪽 "▸ 노이에게"를 누르면 노이 → 시안 → 둘 다(@이름을 붙여 보낸다. 직접 @를 쓰면 그대로)
    //   - 말하기: 이 PC의 Whisper 받아쓰기. 다음 한마디를 글로 바꿔 바로 보낸다. "노이야"·"시안아"로 불러도 된다
    //     (Windows 설정 → 개인 정보 → 음성 → "온라인 음성 인식"이 켜져 있어야 한다. 소리는 Microsoft 서버로 간다)
    //   - 보낸 뒤에도 열어 둔다. Esc·✕·바깥 클릭으로 닫고, 아무것도 안 하고 60초 지나면 닫힌다
    bool chatOpen;
    float lastSendAt = -100f, lastChatAudioAt = -100f; // 목소리가 올 답인지(머리 위에 글을 먼저 띄울지) 판단용

    // 목소리로 읽어 줄 답을 기다리는 중인지: 목소리 켬 + (재생·대기 중이거나, 방금 문장 목소리가 왔거나, 막 말을 보냈거나)
    bool WaitingVoice() => voice != null && voice.Enabled && (voice.Busy || Time.time - lastChatAudioAt < 8f || Time.time - lastSendAt < 12f);
    Vector2 chatScroll; // 대화창 스크롤(새 말이 오면 맨 아래로)
    float chatContent;
    Rect chatRect;
    string chatText = "";
    Body chatTarget;
    string chatTo = ""; // "noi" / "sian" / "" = 둘 다
    bool chatFocusPending;
    float chatActiveAt;
    string chatNotice = ""; // 음성 인식 안내·오류
    const float ChatIdleClose = 60f, PanelW = 380f, ConvMaxH = 300f;
    readonly List<(string who, string text)> chatLog = new(); // 최근 대화(나·noi·sian)
    readonly Dictionary<string, string> streamingText = new();  // 답이 흐르는 중인 말(끝나면 chatLog로)
    VoiceInput ears;   // 마이크(이름 부르기·말하기 버튼)
    JObject perm;      // 답을 기다리는 허락 질문(permission.request). 대화창에 [허락] [거절]을 띄운다
    bool hearing;      // 지금 할 말을 듣는 중(말하기 버튼을 눌렀거나, 이름만 부른 뒤)
    float hearUntil;


    static string NameOf(string id) => id == "noi" ? "노이" : id == "sian" ? "시안" : "둘 다";
    static Color ColorOf(string id) => id == "noi" ? new Color(1f, 0.55f, 0.75f) : id == "sian" ? new Color(0.45f, 0.85f, 1f) : Color.white;

    void Log(string who, string text)
    {
        text = text.Trim();
        if (text.Length == 0) return;
        chatLog.Add((who, text));
        if (chatLog.Count > 30) chatLog.RemoveAt(0);
    }

    void LoadHistory(JObject d)
    {
        // 연결하면 서버가 대화 기록을 보낸다. 마지막 것들을 대화창의 최근 대화로
        if (d?["pendingPermission"] is JObject waitingPerm) OnPermission(waitingPerm); // 켜기 전에 이미 묻고 있던 허락 질문
        chatLog.Clear();
        if (d?["messages"] is not JArray arr) return;
        foreach (var m in arr)
        {
            var role = (string)m["role"];
            if (role == "user") Log("나", (string)m["text"] ?? "");
            else if (role == "assistant")
            {
                var text = "";
                if (m["blocks"] is JArray blocks) foreach (var b in blocks) if ((string)b["type"] == "text") text += (string)b["text"];
                Log((string)m["agentId"] ?? "", text);
            }
        }
    }

    void OpenChat(Body target, bool takeFocus = true)
    {
        chatOpen = true;
        chatTarget = target;
        chatTo = target.Look.Id;
        chatText = "";
        chatNotice = "";
        chatFocusPending = true;
        chatActiveAt = Time.time;
        menuOpen = false;
        Input.imeCompositionMode = IMECompositionMode.On; // 한글 입력
        if (takeFocus) TransparentWindow.Focus(); // 키보드 입력을 받으려면 이 창이 앞에 있어야 한다
    }

    void CloseChat()
    {
        chatOpen = false;
        StopDictation(false);
        Input.imeCompositionMode = IMECompositionMode.Auto;
    }

    void SendChat()
    {
        var text = chatText.Trim();
        chatText = "";
        chatActiveAt = Time.time;
        chatFocusPending = true; // 보낸 뒤에도 입력창에 그대로 커서
        if (text.Length == 0 || client == null) return;
        if (!text.Contains("@") && chatTo != "") text = $"@{NameOf(chatTo)} {text}";
        client.Post("chat.send", new JObject { ["text"] = text });
        lastSendAt = Time.time;
        if (chatTo != "" && bodies.TryGetValue(chatTo, out var b)) b.Look.SetExpression("surprised");
    }

    // ── 음성 입력(이 PC의 Whisper 받아쓰기 서버. Windows 음성 인식은 이 PC에서 한국어를 지원하지 않는다) ──
    //   - 부르면 듣기(WakeOn): 마이크를 열어 두고 "노이야"·"시안아"로 시작하는 말만 받는다. "노이야, 오늘 일정 알려 줘"처럼 이어 말하면 바로 보낸다.
    //     이름만 부르면 대화창을 열고 다음 말을 기다린다
    //   - 말하기 버튼: 다음 한마디를 그대로 보낸다
    //   - 재생 중에는 AEC 뒤의 사용자 음성으로 끼어든다. 이때 이름을 생략하면 말하던 캐릭터에게 보낸다.
    // 앞에 "에이," 같은 짧은 군소리가 붙어도 받는다. "노이즈"는 이름이 아니다
    static readonly System.Text.RegularExpressions.Regex WakeNoi = new(@"^(?:[가-힣]{1,2}[\s,.!?~]+)?(?:노이\s*(?:야|아|여)?(?!즈)|놓이야|노위야|노야)[\s,.!?~]*");
    static readonly System.Text.RegularExpressions.Regex WakeSian = new(@"^(?:[가-힣]{1,2}[\s,.!?~]+)?(?:(?:시안|시한|시완|씨안)\s*(?:아|이)?|시아나)[\s,.!?~]*");

    bool WakeOn
    {
        get => PlayerPrefs.GetInt("wake", 1) == 1;
        set
        {
            PlayerPrefs.SetInt("wake", value ? 1 : 0);
            if (ears == null) return;
            if (value) ears.StartListening(); else if (!hearing) ears.StopListening();
        }
    }

    void HearTick()
    {
        // 허락 질문이 기다리는데 대화창이 닫혀 있으면 연다(답할 때까지 일이 멈춰 있다)
        if (perm != null && !chatOpen && bodies.TryGetValue((string)perm["agentId"] ?? "noi", out var asker)) OpenChat(asker, false);
        if (ears == null) return;
        ears.CanDuck = hearing || (WakeOn && !focus);
        if (hearing && Time.time > hearUntil && !ears.Busy)
        {
            StopDictation(false);
            chatNotice = ears.ServerDown ? "받아쓰기 서버가 꺼져 있어요." : "아무 말도 못 들었어요.";
        }
    }

    static string SpeechKey(string text) => System.Text.RegularExpressions.Regex.Replace(text ?? "", @"[^\p{L}\p{N}]", "").ToLowerInvariant();

    void OnHeard(string text, VoicePlayer.Line overlap)
    {
        var key = SpeechKey(text);
        // An exact fragment of a long played sentence can leak through on cold start.
        if (overlap != null && key.Length >= 5 && SpeechKey(overlap.text).Contains(key)) return;
        if (hearing)
        {
            voice.Interrupt(overlap);
            StopDictation(false);
            chatNotice = "";
            chatText = text;
            SendChat();
            return;
        }
        if (!WakeOn || focus || !Ready) return;
        text = text.TrimStart(' ', ',', '.', '!', '?');
        var id = "noi";
        var m = WakeNoi.Match(text);
        if (!m.Success) { m = WakeSian.Match(text); id = "sian"; }
        if (!m.Success && overlap == null) return;
        if (!m.Success) id = overlap.agentId;
        if (!bodies.TryGetValue(id, out var body)) return;
        var rest = m.Success ? text.Substring(m.Length).Trim() : text;
        voice.Interrupt(overlap);
        if (overlap != null && SpeechKey(rest) is ("잠깐" or "잠깐만" or "잠시만" or "그만" or "멈춰"))
        {
            if (!chatOpen || chatTarget != body) OpenChat(body, false);
            StartDictation();
            return;
        }
        if (!chatOpen || chatTarget != body) OpenChat(body, false);
        body.Look.SetExpression("surprised");
        if (rest.Length >= 2) { chatText = rest; SendChat(); }
        else { Say(id, id == "noi" ? "네, 주인님?" : "응.", 3f); StartDictation(); }
    }

    void StartDictation()
    {
        if (ears == null || hearing) return;
        ears.StartListening();
        if (!ears.Available) { chatNotice = "마이크를 찾지 못했어요."; return; }
        hearing = true;
        hearUntil = Time.time + 8f;
        ears.EndSilence = 1.2f; // 할 말은 중간에 조금 쉬어도 끊지 않는다
        chatNotice = "말씀하세요";
    }

    void StopDictation(bool keep)
    {
        hearing = false;
        if (ears == null) return;
        ears.EndSilence = 0.8f;
        if (!WakeOn) ears.StopListening();
    }

    // 허락 질문: Tool을 실행해도 되는지 서버가 모든 기기에 묻는다. 전에는 마스코트에 이 창이 없어서, 마스코트로 시킨 일이 웹 화면을 열 때까지 멈춰 있었다
    static readonly Dictionary<string, string> ToolNames = new()
    {
        ["web_search"] = "웹 검색", ["web_fetch"] = "웹 페이지 읽기", ["mail_send"] = "메일 보내기", ["mail_draft"] = "메일 초안 만들기",
        ["pc"] = "PC 조작", ["write_file"] = "파일 쓰기", ["edit_file"] = "파일 고치기", ["create_event"] = "일정 만들기",
    };

    void OnPermission(JObject d)
    {
        if (d == null) return;
        perm = d;
        chatActiveAt = Time.time;
        var id = (string)d["agentId"] ?? "noi";
        if (!chatOpen && bodies.TryGetValue(id, out var body)) OpenChat(body, false);
    }

    string PermText()
    {
        var name = (string)perm["name"] ?? "";
        var input = perm["input"];
        var detail = input is JObject o ? o.ToString(Newtonsoft.Json.Formatting.None) : input?.ToString() ?? "";
        if (input is JValue v && v.Type == JTokenType.String) { try { detail = JObject.Parse((string)v).ToString(Newtonsoft.Json.Formatting.None); } catch { /* 글 그대로 */ } }
        if (detail.Length > 110) detail = detail.Substring(0, 110) + " ...";
        return $"{NameOf((string)perm["agentId"] ?? "")}: {(ToolNames.TryGetValue(name, out var ko) ? ko : name)} 허락이 필요해요" + (detail.Length > 2 ? "\n" + detail : "");
    }

    void Decide(string decision)
    {
        if (perm == null || client == null) return;
        client.Post("permission.decide", new JObject { ["toolUseId"] = (string)perm["toolUseId"], ["decision"] = decision });
        perm = null;
        chatActiveAt = Time.time;
        chatFocusPending = true;
    }

    void DrawChat()
    {
        if (chatText.Length == 0 && streamingText.Count == 0 && !hearing && perm == null && Time.time - chatActiveAt > ChatIdleClose) { CloseChat(); return; }

        // 대화 내용: 끝에서부터 높이가 찰 때까지
        var items = new List<(string who, string text, bool live)>();
        foreach (var (who, text) in chatLog) items.Add((who, text, false));
        foreach (var kv in streamingText) items.Add((kv.Key, kv.Value, true));
        const float pad = 10f, bubbleMaxW = PanelW - 2 * pad - 40;
        var layout = new List<(string who, string text, bool live, float w, float h)>();
        var content = 0f;
        for (var i = Mathf.Max(0, items.Count - 30); i < items.Count; i++) // 최근 30개까지, 글은 자르지 않는다(넘치면 스크롤)
        {
            var (who, text, live) = items[i];
            var shown = live ? text + " ▍" : text;
            var c = new GUIContent(shown);
            var w = Mathf.Min(bubbleMaxW, chatTextStyle.CalcSize(c).x + 20);
            // 답이 짧으면("응.") 말풍선이 이름보다 좁아져 이름이 잘렸다 → 이름 너비만큼은 확보
            if (who != "나") w = Mathf.Max(w, nameStyle.CalcSize(new GUIContent(who == "noi" || who == "sian" ? NameOf(who) : who)).x + 24);
            var h = chatTextStyle.CalcHeight(c, w - 20) + 12 + (who == "나" ? 0 : 16);
            layout.Add((who, shown, live, w, h));
            content += h + 6;
        }
        var total = Mathf.Min(content, ConvMaxH);
        if (content > chatContent + 1f) chatScroll.y = content; // 새 말이 오거나 늘어나면 맨 아래로
        chatContent = content;

        var noticeH = chatNotice.Length > 0 ? 34f : 0f;
        var permH = perm != null ? 76f : 0f;
        var h0 = 30f + total + permH + noticeH + 46f;
        // 화면 오른쪽 아래(작업 표시줄 위)에 고정. 전에는 캐릭터 머리 옆을 따라다녀서, 캐릭터가 걷거나 벽을 타면 입력창이 같이 움직였다
        var x = Screen.width - PanelW - 16;
        var y = Mathf.Max(4, Screen.height - h0 - 56);
        chatRect = new Rect(x, y, PanelW, h0);
        GUI.DrawTexture(chatRect, menuTex);

        // 위쪽: 받는 사람 · 웹 · 닫기
        nameStyle.normal.textColor = ColorOf(chatTo);
        if (GUI.Button(new Rect(x + 8, y + 5, 140, 20), $"▸ {NameOf(chatTo)}에게", nameStyle))
        {
            chatTo = chatTo == "noi" ? "sian" : chatTo == "sian" ? "" : "noi";
            chatActiveAt = Time.time;
            chatFocusPending = true;
        }
        nameStyle.normal.textColor = new Color(1, 1, 1, 0.6f);
        if (GUI.Button(new Rect(x + PanelW - 92, y + 5, 52, 20), "웹에서", nameStyle)) Application.OpenURL(config.web);
        if (GUI.Button(new Rect(x + PanelW - 30, y + 5, 22, 20), "✕", nameStyle)) { CloseChat(); return; }

        // 대화(스크롤)
        chatScroll = GUI.BeginScrollView(new Rect(x, y + 30, PanelW, total), chatScroll, new Rect(0, 0, PanelW - 16, content), false, false);
        var cy = 0f;
        foreach (var (who, text, live, w, h) in layout)
        {
            var mine = who == "나";
            var bx = mine ? PanelW - 16 - pad - w : pad;
            var r = new Rect(bx, cy, w, h);
            GUI.DrawTexture(r, mine ? mineTex : theirsTex);
            var ty = r.y + 6;
            if (!mine)
            {
                nameStyle.normal.textColor = ColorOf(who);
                GUI.Label(new Rect(r.x + 10, ty - 3, w - 16, 19), who == "noi" || who == "sian" ? NameOf(who) : who, nameStyle);
                ty += 16;
            }
            GUI.Label(new Rect(r.x + 10, ty, w - 20, h - (ty - r.y) - 4), text, chatTextStyle);
            cy += h + 6;
        }
        GUI.EndScrollView();
        if (layout.Count == 0) GUI.Label(new Rect(x + pad, y + 30, PanelW - 2 * pad, 20), "무슨 얘기 할까요?", logStyle);

        // 허락 질문: 무엇을 하려는지 + [허락] [거절]
        if (perm != null)
        {
            var py = y + 30 + total;
            GUI.Label(new Rect(x + pad, py + 2, PanelW - 2 * pad, 38), PermText(), logStyle);
            if (GUI.Button(new Rect(x + PanelW - 152, py + 42, 68, 28), "허락", micStyle)) Decide("allow");
            if (perm != null && GUI.Button(new Rect(x + PanelW - 78, py + 42, 68, 28), "거절", micOnStyle)) Decide("deny");
        }

        // 안내(음성 인식)
        if (noticeH > 0) GUI.Label(new Rect(x + pad, y + h0 - 46 - noticeH + 4, PanelW - 2 * pad, noticeH - 6), chatNotice, logStyle);

        // 입력 줄: [입력칸] [말하기]
        var e = Event.current;
        if (e.type == EventType.KeyDown && GUI.GetNameOfFocusedControl() == "mascot-chat")
        {
            chatActiveAt = Time.time;
            // 한글 조합 중의 Enter는 글자 확정이라 보내지 않는다
            if ((e.keyCode == KeyCode.Return || e.keyCode == KeyCode.KeypadEnter) && string.IsNullOrEmpty(Input.compositionString)) { e.Use(); SendChat(); return; }
            if (e.keyCode == KeyCode.Escape) { e.Use(); CloseChat(); return; }
        }
        var iy = y + h0 - 40;
        GUI.SetNextControlName("mascot-chat");
        var field = new Rect(x + 8, iy, PanelW - 16 - 70, 32);
        chatText = GUI.TextField(field, chatText, 500, inputStyle);
        Input.compositionCursorPos = new Vector2(field.x + 8, field.yMax);
        var listening = hearing;
        if (GUI.Button(new Rect(x + PanelW - 74, iy, 66, 32), listening ? "■ 그만" : "말하기", listening ? micOnStyle : micStyle))
        {
            chatActiveAt = Time.time;
            if (listening) StopDictation(true); else StartDictation();
        }
        if (chatFocusPending) { GUI.FocusControl("mascot-chat"); chatFocusPending = false; }
    }

    void DrawMenu()
    {
        var items = new List<(string, Action)>
        {
            ("말 걸기", () => OpenChat(menuTarget)),
            ("춤추기", () => menuTarget.PlayTouchReaction("dance", Character.DanceSeconds)),
            ("웹 채팅 열기", () => Application.OpenURL(config.web)),
            (WakeOn ? "부르면 듣기 끄기" : "부르면 듣기 켜기", () => { WakeOn = !WakeOn; Say(menuTarget.Look.Id, WakeOn ? "이름 부르면 들을게요." : "이제 안 들을게요."); }),
            (voice != null && voice.Enabled ? "목소리 끄기" : "목소리 켜기", () => { if (voice != null) voice.Enabled = !voice.Enabled; }),
            ("여기로 와", () => { var at = menuRect.position; foreach (var b in bodies.Values) b.TeleportTo(SpotNear(at, b == bodies["sian"] ? 1.6f : -1.2f)); }),
            (menuTarget.Look.Id == "noi" ? "노이 순간이동" : "시안 순간이동", () => menuTarget.TeleportTo(menuTarget.RandomSpot())),
            (focus && pomodoroEnd < 0 ? "집중 모드 끄기" : "집중 모드 켜기", () => { focus = !(focus && pomodoroEnd < 0); pomodoroEnd = -1; Say(focus ? "sian" : "noi", focus ? "조용히 있을게." : "이제 떠들어도 되죠?"); }),
            (pomodoroEnd > 0 ? "포모도로 그만" : "포모도로 25분", () =>
            {
                if (pomodoroEnd > 0) { pomodoroEnd = -1; focus = false; Say("noi", "포모도로 끝! 수고했어요."); }
                else { pomodoroWork = true; focus = true; pomodoroEnd = Time.time + WorkMin * 60f; Say("sian", "25분. 시작."); }
            }),
            ("끄기", Application.Quit),
        };
        menuRect.height = items.Count * 30 + 12;
        menuRect.y = Mathf.Clamp(menuRect.y, 0, Mathf.Max(0, Screen.height - menuRect.height));
        GUI.DrawTexture(menuRect, menuTex);
        for (var i = 0; i < items.Count; i++)
        {
            var r = new Rect(menuRect.x + 6, menuRect.y + 6 + i * 30, menuRect.width - 12, 28);
            if (GUI.Button(r, items[i].Item1, menuStyle)) { menuOpen = false; items[i].Item2(); }
        }
    }

    Vector2 SpotNear(Vector2 guiPos, float dx)
    {
        var w = cam.ScreenToWorldPoint(new Vector3(guiPos.x, Screen.height - guiPos.y, 10));
        var x = Desktop.ClampToMonitors(w.x + dx, 1.5f);
        return new Vector2(x, Desktop.GroundBelow(x, w.y, out _) + 0.02f);
    }

    void MakeStyles()
    {
        // 한국어가 나오게 Windows 글꼴(맑은 고딕)을 쓴다
        var font = Font.CreateDynamicFontFromOSFont(new[] { "Malgun Gothic", "맑은 고딕", "Arial" }, 15);
        textStyle = new GUIStyle(GUI.skin.label) { font = font, fontSize = 15, wordWrap = true, richText = false };
        textStyle.normal.textColor = Color.white;
        nameStyle = new GUIStyle(textStyle) { fontSize = 12, fontStyle = FontStyle.Bold, wordWrap = false, clipping = TextClipping.Overflow };
        hintStyle = new GUIStyle(textStyle) { fontSize = 12, alignment = TextAnchor.MiddleCenter, wordWrap = false };
        hintStyle.normal.textColor = new Color(1, 1, 1, 0.9f);
        logStyle = new GUIStyle(textStyle) { fontSize = 12, wordWrap = true };
        logStyle.normal.textColor = new Color(1, 1, 1, 0.7f);
        chatTextStyle = new GUIStyle(textStyle) { fontSize = 14, wordWrap = true };
        mineTex = Solid(new Color(0.16f, 0.4f, 0.62f, 0.95f));
        theirsTex = Solid(new Color(1f, 1f, 1f, 0.08f));
        micStyle = new GUIStyle(GUI.skin.button) { font = font, fontSize = 13, alignment = TextAnchor.MiddleCenter };
        micStyle.normal.background = micStyle.hover.background = Solid(new Color(0.16f, 0.45f, 0.75f, 1f));
        micStyle.active.background = Solid(new Color(0.12f, 0.35f, 0.6f, 1f));
        micStyle.normal.textColor = micStyle.hover.textColor = micStyle.active.textColor = Color.white;
        micOnStyle = new GUIStyle(micStyle);
        micOnStyle.normal.background = micOnStyle.hover.background = Solid(new Color(0.85f, 0.25f, 0.3f, 1f));
        bubbleTex = Solid(new Color(0.08f, 0.09f, 0.12f, 0.88f));
        menuTex = Solid(new Color(0.1f, 0.11f, 0.15f, 0.96f));
        menuStyle = new GUIStyle(GUI.skin.button) { font = font, fontSize = 14, alignment = TextAnchor.MiddleLeft, padding = new RectOffset(10, 6, 2, 2) };
        menuStyle.normal.background = Solid(new Color(0, 0, 0, 0));
        menuStyle.hover.background = Solid(new Color(1, 1, 1, 0.12f));
        menuStyle.active.background = Solid(new Color(1, 1, 1, 0.2f));
        menuStyle.normal.textColor = menuStyle.hover.textColor = menuStyle.active.textColor = Color.white;
        inputStyle = new GUIStyle(GUI.skin.textField) { font = font, fontSize = 15, padding = new RectOffset(8, 8, 5, 5) };
        inputStyle.normal.background = inputStyle.focused.background = inputStyle.hover.background = Solid(new Color(1, 1, 1, 0.1f));
        inputStyle.normal.textColor = inputStyle.focused.textColor = inputStyle.hover.textColor = Color.white;
    }

    static Texture2D Solid(Color c)
    {
        var t = new Texture2D(1, 1);
        t.SetPixel(0, 0, c);
        t.Apply();
        return t;
    }

    void OnDestroy()
    {
        StopDictation(false);
        fileDrop?.Dispose();
        client?.Dispose();
    }
}
