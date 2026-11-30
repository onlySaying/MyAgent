using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;
using UnityEngine;

// 바탕화면 마스코트 본체입니다. 장면(Scene)에 아무것도 놓지 않고 코드로 다 만든다(명령줄로 빌드하려고).
//   - 노이·시안이 각자 바탕화면을 돌아다닌다(Body): 작업 표시줄·창 윗변에 서고, 걷고, 노이는 가끔 순간이동
//   - 마우스: 잡아서 끌기·던지기, 세게 흔들면 어지러워함, 머리를 문지르면 좋아함, 더블클릭은 웹 채팅
//   - 우클릭 메뉴: 채팅 열기 / 여기로 와 / 순간이동 / 집중 모드 / 포모도로 / 끄기
//   - 서버의 답 조각은 머리 위 말풍선에, 표정은 chat.expression으로
//   - 전체화면 앱(게임·영상·화면 공유) 앞에서는 숨는다
public sealed class MascotApp : MonoBehaviour
{
    [Serializable] class Config { public string server = "ws://127.0.0.1:55558/ws"; public string web = "http://localhost:55558/"; public float scale = 0.5f; public string body = "sd"; } // body: "sd"(SD 프레임, 기본) 또는 "rig"(부품 리그, 실험 중)

    class Bubble { public string text = ""; public float until; public bool streaming; }

    Config config;
    Camera cam;
    readonly Dictionary<string, Body> bodies = new();
    readonly Dictionary<string, Bubble> bubbles = new() { ["noi"] = new Bubble(), ["sian"] = new Bubble() };
    RealtimeClient client;

    // 마우스
    bool wasLeft, wasRight;
    Body dragging, lastClicked;
    float lastClickAt = -10f;
    Vector2 lastCursor;
    float petMeter, petCooldown;
    // 메뉴
    bool menuOpen;
    Rect menuRect;
    Body menuTarget;
    // 집중 모드·포모도로
    bool focus;
    float pomodoroEnd = -1f;
    bool pomodoroWork;
    const float WorkMin = 25f, BreakMin = 5f;

    GUIStyle textStyle, nameStyle, hintStyle, menuStyle;
    Texture2D bubbleTex, menuTex;

    [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
    static void Boot() => new GameObject("Mascot").AddComponent<MascotApp>();

    void Start()
    {
        Application.runInBackground = true;
        Application.targetFrameRate = 30; // 바탕화면에 늘 떠 있으니 가볍게
        QualitySettings.vSyncCount = 0;
        TransparentWindow.Init();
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
        Character.PreferRig = config.body != "sd";
        var main = Desktop.MainFloor(); // 주 모니터 오른쪽 아래에서 시작
        bodies["noi"] = Body.Create("noi", new Vector2(main.x2 - 4.2f, main.y + 2f), config.scale, 10);
        bodies["sian"] = Body.Create("sian", new Vector2(main.x2 - 1.8f, main.y + 2f), config.scale, 0);
        TransparentWindow.OnDisplaysChanged += () => StartCoroutine(Relocate());
        foreach (var b in bodies.Values)
        {
            var body = b;
            body.OnReaction += r => React(body, r);
        }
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
        if (deviceId.Length == 0) { deviceId = "mascot-" + Guid.NewGuid().ToString("N").Substring(0, 12); PlayerPrefs.SetString("deviceId", deviceId); }
        client = new RealtimeClient(config.server, deviceId);
        client.OnMessage += Handle;
    }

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
            case "chat.userMessage": // 주인님이 새로 말했다 → 지난 말풍선 정리
                foreach (var b in bubbles.Values) { b.text = ""; b.until = 0; b.streaming = false; }
                break;
            case "chat.delta":
                if ((string)d?["kind"] != "text") break;
                if (bubbles.TryGetValue((string)d["agentId"] ?? "", out var bub))
                {
                    if (!bub.streaming) { bub.text = ""; bub.streaming = true; }
                    bub.text += (string)d["text"];
                    bub.until = float.MaxValue;
                    if (bodies.TryGetValue((string)d["agentId"], out var body)) body.Look.Talk();
                }
                break;
            case "chat.turnEnd":
                if (bubbles.TryGetValue((string)d?["agentId"] ?? "", out var done) && done.streaming)
                {
                    done.streaming = false;
                    done.until = Time.time + Mathf.Clamp(4f + done.text.Length / 15f, 4f, 14f); // 긴 말은 오래
                }
                break;
            case "mascot.alert": Alert(d); break;
            case "mascot.affinity":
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
        TransparentWindow.CheckDisplays(); // 모니터 구성이 바뀌었으면 창을 다시 맞춘다(2초마다 확인)
        cam.orthographicSize = Screen.height / 200f; // 창 크기가 실행 직후 화면 전체로 바뀐다
        Desktop.Refresh(TransparentWindow.Hwnd);
        var hide = Desktop.FullscreenAppInFront; // 게임·영상·화면 공유 중이면 숨는다
        foreach (var b in bodies.Values) { b.Look.SetSuppressed(hide); b.Quiet = focus; }
        if (hide) { TransparentWindow.SetClickThrough(true); menuOpen = false; wasLeft = wasRight = false; return; }
        HandleMouse();
        Pomodoro();
        IdleExpressions();
    }

    void HandleMouse()
    {
        var screen = TransparentWindow.CursorScreen();
        var cursor = (Vector2)cam.ScreenToWorldPoint(new Vector3(screen.x, screen.y, 10));
        var guiPos = new Vector2(screen.x, Screen.height - screen.y);
        Body over = null;
        foreach (var b in bodies.Values) { if (b.HitTest(cursor)) over = b; b.Look.LookAt(cursor); }
        var overMenu = menuOpen && menuRect.Contains(guiPos);
        TransparentWindow.SetClickThrough(over == null && dragging == null && !overMenu); // 캐릭터·메뉴 밖은 뒤 창으로

        var left = TransparentWindow.LeftDown();
        var right = TransparentWindow.RightDown();

        if (menuOpen && left && !wasLeft && !overMenu) menuOpen = false; // 메뉴 밖을 누르면 닫는다

        if (left && !wasLeft && over != null && !overMenu)
        {
            if (over == lastClicked && Time.time - lastClickAt < 0.35f) Application.OpenURL(config.web); // 더블클릭: 웹 채팅
            lastClicked = over;
            lastClickAt = Time.time;
            dragging = over;
            over.BeginDrag(cursor);
            over.Look.SetExpression("surprised");
        }
        if (dragging != null && left) dragging.DragTo(cursor, Time.deltaTime);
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
        if (!left && over != null && over.OverHead(cursor)) petMeter += Mathf.Abs(cursor.x - lastCursor.x);
        if (petMeter > 2.2f && petCooldown <= 0 && over != null)
        {
            petMeter = 0;
            petCooldown = 4f;
            React(over, "pet");
            client.Post("mascot.pet", new JObject { ["agentId"] = over.Look.Id }); // 호감도 +2
        }
        lastCursor = cursor;

        wasLeft = left;
        wasRight = right;
    }

    // ── 반응(서버를 거치지 않는 짧은 말) ──

    static readonly Dictionary<string, string[]> Lines = new()
    {
        ["noi.pet"] = new[] { "헤헤… 한 번 더요.", "어, 어? 갑자기 쓰다듬으면… 좋잖아요.", "머리 쓰다듬는 거, 기억 노트에 적어 둘 거예요." },
        ["sian.pet"] = new[] { "…응.", "그만해. …아니, 조금만.", "노이한테도 해 줘." },
        ["noi.dizzy"] = new[] { "으아아 그만그만! 픽셀 다 빠져요!", "세상이 빙글빙글… 주인님 미워요." },
        ["sian.dizzy"] = new[] { "…내려 줘.", "흔들지 마. 파일 정리하다 말았어." },
        ["noi.thrown"] = new[] { "꺄아아—!", "던지는 게 어딨어요!" },
        ["sian.thrown"] = new[] { "……", "주인님." },
        ["noi.landed"] = new[] { "아야… 착지 10점 만점에 3점.", "괜찮아요! 아마도요." },
        ["sian.landed"] = new[] { "괜찮아.", "…착지는 했어." },
    };
    static readonly Dictionary<string, string> Faces = new()
    {
        ["noi.pet"] = "flustered", ["sian.pet"] = "proud", ["noi.dizzy"] = "shocked", ["sian.dizzy"] = "sulky",
        ["noi.thrown"] = "surprised", ["sian.thrown"] = "surprised", ["noi.landed"] = "worried", ["sian.landed"] = "neutral",
    };

    void React(Body b, string what)
    {
        var key = $"{b.Look.Id}.{what}";
        if (Faces.TryGetValue(key, out var face)) b.Look.SetExpression(face);
        if (what == "dizzy") b.Plop(1.8f); // 내려놓으면 잠깐 털썩 주저앉아 있다
        if (focus || !Lines.TryGetValue(key, out var lines)) return;
        var bub = bubbles[b.Look.Id];
        if (bub.streaming) return; // 서버 답을 말하는 중이면 끼어들지 않는다
        bub.text = lines[UnityEngine.Random.Range(0, lines.Length)];
        bub.until = Time.time + 2.8f;
    }

    void Alert(JObject d)
    {
        // 일정·할 일 알림: 노이가 바닥으로 내려와 30초 동안 뛰어다니며 알리고, 띵동 소리. 집중 모드여도 알린다
        var title = (string)d?["title"] ?? "";
        var soon = (string)d?["when"] == "soon";
        var minutes = (int?)d?["minutes"] ?? 0;
        var noi = bodies["noi"];
        noi.Alarm(30f);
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
            cam.gameObject.AddComponent<AudioListener>();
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
            if (string.IsNullOrEmpty(b.text) || Time.time > b.until) continue;
            var body = bodies[id];
            if (body.Now == Body.State.Teleport) continue;
            var p = cam.WorldToScreenPoint(body.Look.HeadTop);
            var shown = b.text.Length > 160 ? "…" + b.text.Substring(b.text.Length - 160) : b.text;
            var content = new GUIContent(shown);
            var width = 270f;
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
    }

    void DrawMenu()
    {
        var items = new List<(string, Action)>
        {
            ("채팅 열기", () => Application.OpenURL(config.web)),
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
        nameStyle = new GUIStyle(textStyle) { fontSize = 12, fontStyle = FontStyle.Bold, wordWrap = false };
        hintStyle = new GUIStyle(textStyle) { fontSize = 12, alignment = TextAnchor.MiddleCenter, wordWrap = false };
        hintStyle.normal.textColor = new Color(1, 1, 1, 0.9f);
        bubbleTex = Solid(new Color(0.08f, 0.09f, 0.12f, 0.88f));
        menuTex = Solid(new Color(0.1f, 0.11f, 0.15f, 0.96f));
        menuStyle = new GUIStyle(GUI.skin.button) { font = font, fontSize = 14, alignment = TextAnchor.MiddleLeft, padding = new RectOffset(10, 6, 2, 2) };
        menuStyle.normal.background = Solid(new Color(0, 0, 0, 0));
        menuStyle.hover.background = Solid(new Color(1, 1, 1, 0.12f));
        menuStyle.active.background = Solid(new Color(1, 1, 1, 0.2f));
        menuStyle.normal.textColor = menuStyle.hover.textColor = menuStyle.active.textColor = Color.white;
    }

    static Texture2D Solid(Color c)
    {
        var t = new Texture2D(1, 1);
        t.SetPixel(0, 0, c);
        t.Apply();
        return t;
    }

    void OnDestroy() => client?.Dispose();
}
