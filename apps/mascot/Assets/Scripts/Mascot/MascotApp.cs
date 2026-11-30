using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;
using UnityEngine;

// 바탕화면 마스코트 본체입니다. 장면(Scene)에 아무것도 놓지 않고 코드로 다 만든다(에디터를 열지 않고 명령줄로 빌드하려고).
//   - 화면 오른쪽 아래에 노이·시안이 서 있다. 끌어서 옮길 수 있고 위치를 기억한다
//   - 서버의 답 조각(chat.delta)을 머리 위 말풍선에 흘려 보여 주고, 말하는 동안 통통 튄다
//   - 표정은 서버의 chat.expression으로 바꾼다. 한동안 아무 일 없으면 기본 얼굴로, 새벽 2~5시면 졸린 얼굴로
//   - 캐릭터 더블클릭: 웹 채팅 열기 / 우클릭 두 번: 끄기
public sealed class MascotApp : MonoBehaviour
{
    [Serializable] class Config { public string server = "ws://127.0.0.1:55558/ws"; public string web = "http://localhost:55558/"; public float scale = 0.6f; }

    class Bubble { public string text = ""; public float until; public bool streaming; }

    Config config;
    Vector2 offsetFromCorner; // 오른쪽 아래 모서리에서 떨어진 거리(픽셀). 기본: 오른쪽에서 320px, 바닥에 붙음

    void Place()
    {
        cam.orthographicSize = Screen.height / 200f; // 실제 창(백버퍼) 크기 기준. 100픽셀 = 1유닛
        root.position = new Vector3((Screen.width / 2f - offsetFromCorner.x) / 100f, (-Screen.height / 2f + offsetFromCorner.y) / 100f, 0);
    }
    Camera cam;
    Transform root;
    readonly Dictionary<string, Character> chars = new();
    readonly Dictionary<string, Bubble> bubbles = new() { ["noi"] = new Bubble(), ["sian"] = new Bubble() };
    RealtimeClient client;

    bool wasLeft, wasRight, dragging;
    Vector3 dragOffset;
    float lastClick = -10f, quitArmedUntil = -10f;
    GUIStyle textStyle, nameStyle, hintStyle;
    Texture2D bubbleTex;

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
        cam.orthographicSize = Screen.height / 200f; // 100픽셀 = 1유닛(Place()가 매 프레임 실제 크기로 고친다)
        cam.clearFlags = CameraClearFlags.SolidColor;
        cam.allowHDR = false;  // HDR·MSAA 버퍼를 거치면 알파가 사라져 투명 창이 검게 나온다
        cam.allowMSAA = false;
        cam.backgroundColor = new Color(0, 0, 0, 0); // 알파 0 = 투명(빌드에서 DWM이 뒤를 비춘다)
        cam.transform.position = new Vector3(0, 0, -10);

        root = new GameObject("Sisters").transform;
        // 위치는 "화면 오른쪽 아래에서 얼마나 떨어졌나"(픽셀)로 기억한다. 창 크기가 실행 직후 바뀌어도, 해상도가 달라져도 같은 자리
        offsetFromCorner = new Vector2(PlayerPrefs.GetFloat("dx", 320f), PlayerPrefs.GetFloat("dy", TransparentWindow.TaskbarInset())); // 기본: 작업 표시줄 바로 위
        Place();
        chars["noi"] = Character.Create("noi", root, new Vector3(-1.45f, 0, 0), config.scale, 10);   // 노이 왼쪽 앞
        chars["sian"] = Character.Create("sian", root, new Vector3(1.25f, 0.15f, 0), config.scale, 0); // 시안 오른쪽 뒤

        var deviceId = PlayerPrefs.GetString("deviceId", "");
        if (deviceId.Length == 0) { deviceId = "mascot-" + Guid.NewGuid().ToString("N").Substring(0, 12); PlayerPrefs.SetString("deviceId", deviceId); }
        client = new RealtimeClient(config.server, deviceId);
        client.OnMessage += Handle;
    }

    Config LoadConfig()
    {
        var path = Path.Combine(Application.streamingAssetsPath, "mascot.json");
        try { return File.Exists(path) ? JsonUtility.FromJson<Config>(File.ReadAllText(path)) : new Config(); }
        catch { return new Config(); }
    }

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
                    if (chars.TryGetValue((string)d["agentId"], out var c)) c.Talk();
                }
                break;
            case "chat.turnEnd":
                if (bubbles.TryGetValue((string)d?["agentId"] ?? "", out var done) && done.streaming)
                {
                    done.streaming = false;
                    done.until = Time.time + Mathf.Clamp(4f + done.text.Length / 15f, 4f, 14f); // 긴 말은 오래 보여 준다
                }
                break;
            case "chat.expression":
                if (chars.TryGetValue((string)d?["agentId"] ?? "", out var who)) who.SetExpression((string)d["expression"]);
                break;
        }
    }

    void Update()
    {
        client?.Pump();
        if (!dragging) Place(); // 창 크기가 바뀌었을 수 있다(실행 직후 화면 전체로 바뀐다)
        HandleMouse();
        IdleExpressions();
    }

    void IdleExpressions()
    {
        var hour = DateTime.Now.Hour;
        var lateNight = hour >= 2 && hour < 5;
        foreach (var c in chars.Values)
        {
            if (c.IsTalking || bubbles[c.Id].streaming) continue;
            var idle = Time.time - c.LastExpressionAt;
            if (lateNight && idle > 60f && c.Expression != "sleepy") c.SetExpression("sleepy"); // 새벽엔 졸리다
            else if (!lateNight && c.Expression != "neutral" && idle > 25f) c.SetExpression("neutral"); // 한동안 조용하면 기본 얼굴
        }
    }

    void HandleMouse()
    {
        var screen = TransparentWindow.CursorScreen();
        var world = (Vector2)cam.ScreenToWorldPoint(new Vector3(screen.x, screen.y, 10));
        var over = false;
        foreach (var c in chars.Values) over |= c.HitTest(world);
        TransparentWindow.SetClickThrough(!over && !dragging); // 캐릭터 위가 아니면 클릭이 뒤 창으로

        var left = TransparentWindow.LeftDown();
        if (left && !wasLeft && over)
        {
            if (Time.time - lastClick < 0.35f) Application.OpenURL(config.web); // 더블클릭: 웹 채팅
            lastClick = Time.time;
            dragging = true;
            dragOffset = root.position - (Vector3)world;
        }
        if (dragging && left) root.position = (Vector3)world + dragOffset;
        if (dragging && !left)
        {
            dragging = false;
            offsetFromCorner = new Vector2(Screen.width / 2f - root.position.x * 100f, root.position.y * 100f + Screen.height / 2f);
            PlayerPrefs.SetFloat("dx", offsetFromCorner.x);
            PlayerPrefs.SetFloat("dy", offsetFromCorner.y);
            PlayerPrefs.Save();
        }
        wasLeft = left;

        var right = TransparentWindow.RightDown();
        if (right && !wasRight && over)
        {
            if (Time.time < quitArmedUntil) Application.Quit(); // 우클릭 두 번: 끄기
            else quitArmedUntil = Time.time + 3f;
        }
        wasRight = right;
    }

    void OnGUI()
    {
        if (textStyle == null) MakeStyles();
        foreach (var (id, b) in bubbles)
        {
            if (string.IsNullOrEmpty(b.text) || Time.time > b.until) continue;
            var c = chars[id];
            var p = cam.WorldToScreenPoint(c.HeadTop);
            var shown = b.text.Length > 160 ? "…" + b.text.Substring(b.text.Length - 160) : b.text;
            var content = new GUIContent(shown);
            var width = 280f;
            var height = textStyle.CalcHeight(content, width) + 30;
            var rect = new Rect(p.x - width / 2, Screen.height - p.y - height - 6, width, height);
            GUI.DrawTexture(rect, bubbleTex);
            GUI.Label(new Rect(rect.x + 12, rect.y + 6, width - 24, 18), id == "noi" ? "노이" : "시안", nameStyle);
            nameStyle.normal.textColor = id == "noi" ? new Color(1f, 0.55f, 0.75f) : new Color(0.45f, 0.85f, 1f);
            GUI.Label(new Rect(rect.x + 12, rect.y + 24, width - 24, height - 28), content, textStyle);
        }
        if (Time.time < quitArmedUntil) Hint("한 번 더 우클릭하면 꺼져요");
        else if (client != null && !client.Connected) Hint("노이·시안 서버에 연결하는 중…");
    }

    void Hint(string text)
    {
        var p = cam.WorldToScreenPoint(root.position);
        GUI.Label(new Rect(p.x - 160, Screen.height - p.y + 4, 320, 22), text, hintStyle);
    }

    void MakeStyles()
    {
        // 한국어가 나오게 Windows 글꼴(맑은 고딕)을 쓴다. 없으면 기본 글꼴
        var font = Font.CreateDynamicFontFromOSFont(new[] { "Malgun Gothic", "맑은 고딕", "Arial" }, 15);
        textStyle = new GUIStyle(GUI.skin.label) { font = font, fontSize = 15, wordWrap = true, richText = false };
        textStyle.normal.textColor = Color.white;
        nameStyle = new GUIStyle(textStyle) { fontSize = 12, fontStyle = FontStyle.Bold, wordWrap = false };
        hintStyle = new GUIStyle(textStyle) { fontSize = 12, alignment = TextAnchor.MiddleCenter };
        hintStyle.normal.textColor = new Color(1, 1, 1, 0.85f);
        bubbleTex = new Texture2D(1, 1);
        bubbleTex.SetPixel(0, 0, new Color(0.08f, 0.09f, 0.12f, 0.88f));
        bubbleTex.Apply();
    }

    void OnDestroy() => client?.Dispose();
}
