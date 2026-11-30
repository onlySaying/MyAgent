using System.Collections.Generic;
using System.IO;
using UnityEngine;

// 캐릭터 한 명(노이 또는 시안)의 그림입니다. 그림은 실행할 때 StreamingAssets/characters에서 읽는다(바꿔도 다시 빌드할 필요 없음).
//   - 몸: SD 전신 동작 프레임 body/{id}_{동작}_{r|l}.png (scripts/cut-sprites.py가 시트에서 자른다)
//       서기·걷기 4장·앉기·창에 매달리기·버둥·들림(옷덜미 잡힘)·벽 붙기 2장·벽 오르기 2장·착지 2장. 오른쪽/왼쪽을 따로 그린 그림이라 뒤집지 않고 골라 쓴다
//       (뒤집으면 머리핀·단추 위치가 반대로 간다)
//   - 표정: 상반신 10장 {id}_{표정}.png. 몸 그림의 얼굴은 하나뿐이라, 표정은 말풍선 옆 얼굴 그림(Portrait)으로 보여 준다
//   - 몸 프레임이 없으면 예전처럼 상반신 그림을 몸으로 쓴다
//   - 숨쉬기(아주 살짝 위아래), 말하는 동안 통통 튀기
//   - 클릭 판정은 그림의 투명도로 한다. 캐릭터 옆 빈 곳은 뒤의 창으로 클릭이 통과해야 하기 때문
public sealed class Character : MonoBehaviour
{
    public static readonly string[] Expressions =
        { "neutral", "happy", "sulky", "surprised", "flustered", "worried", "shocked", "mischief", "proud", "sleepy" };
    static readonly string[] BodyFrames =
        { "stand", "walk1", "walk2", "walk3", "walk4", "sit", "hang", "flail", "droop", "cling1", "cling2", "climb1", "climb2", "land1", "land2" };
    // 동작 → (프레임들, 초당 프레임)
    static readonly Dictionary<string, (string[] frames, float fps)> Poses = new()
    {
        ["stand"] = (new[] { "stand" }, 0),
        ["walk"] = (new[] { "walk1", "walk2", "walk3", "walk4" }, 7),
        ["run"] = (new[] { "walk1", "walk2", "walk3", "walk4" }, 14),
        ["sit"] = (new[] { "sit" }, 0),
        ["hang"] = (new[] { "hang" }, 0), // 두 손으로 창 끝에 매달린 그림
        ["flail"] = (new[] { "flail" }, 0),
        ["lifted"] = (new[] { "droop" }, 0), // 옷덜미가 잡혀 들린 그림(파일 이름은 droop으로 잘랐다)
        ["cling"] = (new[] { "cling1", "cling2" }, 1.5f),
        ["climb"] = (new[] { "climb1", "climb2" }, 4),
        ["land"] = (new[] { "land1", "land2" }, 6), // 한 번만 재생(마지막 장에서 멈춘다)
    };
    static readonly HashSet<string> Once = new() { "land" };
    // 벽 프레임은 칸의 한쪽(벽)에 붙어 그려져 있다: 피벗에서 벽까지 약 145px(cut-sprites.py의 결과)
    const float WallOffsetPx = 145f;

    public string Id { get; private set; }
    public string Expression { get; private set; } = "neutral";
    public string Pose { get; private set; } = "stand";
    public bool HasBody { get; private set; }
    // 부품 리그(RigBody)가 있으면 그걸로 그린다. mascot.json의 "body": "sd"로 끄면 SD 프레임을 쓴다
    public static bool PreferRig = true;
    RigBody rig;
    public bool IsRig => rig != null;

    readonly Dictionary<string, Sprite> faces = new();
    readonly Dictionary<string, Texture2D> faceTex = new();
    readonly Dictionary<string, Sprite> body = new(); // "walk1_r" 같은 키
    SpriteRenderer front, back; // 상반신 모드: back = 바뀌기 전 표정(사라지는 중), front = 새 표정. 몸 모드: front만
    float fade = 1f;
    float talkUntil;
    float breathPhase;
    float poseStarted;
    int facing = 1;
    Vector3 baseScale;
    NoiseParticles noise;
    public float LastExpressionAt { get; private set; }

    public static Character Create(string id, Transform parent, Vector3 localPos, float scale, int order)
    {
        var go = new GameObject(id);
        go.transform.SetParent(parent, false);
        go.transform.localPosition = localPos;
        go.transform.localScale = Vector3.one * scale;
        var c = go.AddComponent<Character>();
        c.Id = id;
        c.baseScale = go.transform.localScale;
        c.breathPhase = id == "noi" ? 0f : 1.7f; // 둘이 똑같이 숨쉬면 어색하다
        c.back = c.MakeRenderer("back", order);
        c.front = c.MakeRenderer("front", order + 1);
        c.Load();
        if (PreferRig) c.rig = RigBody.TryCreate(id, go.transform, order * 100); // 부품마다 순서가 있어서 캐릭터끼리 겹치지 않게 100 단위
        if (c.rig != null)
        {
            go.transform.localScale = Vector3.one; // 리그는 자기 배율(rig.json의 displayScale)을 쓴다
            c.baseScale = Vector3.one;
            c.front.enabled = c.back.enabled = false;
            c.HasBody = false;
        }
        c.SetExpression("neutral", instant: true);
        c.ShowPose();
        if (id == "noi") c.noise = c.rig != null
            ? NoiseParticles.Create(c.rig.Head, order * 100 + 90, 1.3f)      // 리그: 머리 뼈에 붙인다(고개를 돌리면 같이)
            : NoiseParticles.Create(go.transform, order + 2, c.HasBody ? 2.9f : 3.0f); // 노이의 잡음(글리치 픽셀)
        return c;
    }

    SpriteRenderer MakeRenderer(string name, int order)
    {
        var go = new GameObject(name);
        go.transform.SetParent(transform, false);
        var r = go.AddComponent<SpriteRenderer>();
        r.sortingOrder = order;
        return r;
    }

    static Texture2D ReadPng(string path)
    {
        var tex = new Texture2D(2, 2, TextureFormat.RGBA32, false) { filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp };
        tex.LoadImage(File.ReadAllBytes(path)); // 읽을 수 있는 텍스처라 클릭 판정에 픽셀을 쓸 수 있다
        return tex;
    }

    void Load()
    {
        var dir = Path.Combine(Application.streamingAssetsPath, "characters");
        foreach (var e in Expressions)
        {
            var path = Path.Combine(dir, $"{Id}_{e}.png");
            if (!File.Exists(path)) { Debug.LogWarning($"[Mascot] 그림 없음: {path}"); continue; }
            var tex = ReadPng(path);
            faceTex[e] = tex;
            // 피벗은 아래 가운데. 100픽셀 = 1유닛
            faces[e] = Sprite.Create(tex, new Rect(0, 0, tex.width, tex.height), new Vector2(0.5f, 0f), 100f);
        }
        var missing = 0;
        foreach (var f in BodyFrames)
            foreach (var d in new[] { "r", "l" })
            {
                var path = Path.Combine(dir, "body", $"{Id}_{f}_{d}.png");
                if (!File.Exists(path)) { missing++; continue; }
                var tex = ReadPng(path);
                body[$"{f}_{d}"] = Sprite.Create(tex, new Rect(0, 0, tex.width, tex.height), new Vector2(0.5f, 0f), 100f); // 피벗 = 발
            }
        HasBody = missing == 0;
        if (!HasBody) Debug.LogWarning($"[Mascot] {Id}: 몸 프레임 {missing}장 없음 → 상반신 그림으로 표시");
    }

    public void SetExpression(string e, bool instant = false)
    {
        if (!faces.ContainsKey(e)) e = "neutral";
        LastExpressionAt = Time.time;
        if (e == Expression && !instant) return;
        Expression = e;
        noise?.SetMood(e);
        if (rig != null) { rig.SetExpression(e); return; } // 리그: 몸에 붙은 머리의 표정이 바뀐다
        if (HasBody) return; // 몸 모드: 표정은 Portrait로(말풍선 옆)
        back.sprite = front.sprite;
        front.sprite = faces.TryGetValue(e, out var s) ? s : null;
        fade = instant ? 1f : 0f;
    }

    // 말풍선 옆에 그릴 지금 표정의 상반신 그림(몸 모드에서만 의미가 있다)
    public Texture2D Portrait => HasBody && faceTex.TryGetValue(Expression, out var t) ? t : null;

    // 동작을 바꾼다(같은 동작이면 프레임을 이어서)
    public void SetPose(string pose)
    {
        if (!Poses.ContainsKey(pose)) pose = "stand";
        if (pose == Pose) return;
        rig?.SetPose(pose);
        var keepStep = (Pose is "walk" or "run") && (pose is "walk" or "run"); // 걷기 ↔ 뛰기는 발 순서를 이어서
        if (!keepStep) poseStarted = Time.time;
        Pose = pose;
    }

    void ShowPose()
    {
        if (!HasBody) return;
        var (frames, fps) = Poses[Pose];
        var step = fps <= 0 ? 0 : (int)((Time.time - poseStarted) * fps);
        var i = Once.Contains(Pose) ? Mathf.Min(step, frames.Length - 1) : step % frames.Length;
        front.sprite = body.TryGetValue($"{frames[i]}_{(facing < 0 ? "l" : "r")}", out var s) ? s : null;
    }

    // 마우스 위치(리그는 그쪽으로 고개를 돌린다)
    public void LookAt(Vector2? world) { if (rig != null) rig.LookAt = world; }

    public void Talk(float seconds = 0.35f) => talkUntil = Mathf.Max(talkUntil, Time.time + seconds);
    public bool IsTalking => Time.time < talkUntil;

    void Update()
    {
        if (rig != null) { rig.Talking = IsTalking; return; } // 리그는 RigBody가 움직인다
        if (HasBody)
        {
            ShowPose();
            front.color = Color.white;
            back.sprite = null;
        }
        else
        {
            if (fade < 1f) fade = Mathf.Min(1f, fade + Time.deltaTime / 0.18f);
            front.color = new Color(1, 1, 1, fade);
            back.color = new Color(1, 1, 1, 1f - fade);
        }

        var t = Time.time;
        var still = Pose is "stand" or "sit";
        var breath = still ? 1f + 0.008f * Mathf.Sin(t * 1.6f + breathPhase) : 1f; // 숨쉬기(움직일 때는 프레임이 대신한다)
        transform.localScale = new Vector3(baseScale.x, baseScale.y * breath, baseScale.z);
        var bounce = IsTalking && still ? Mathf.Abs(Mathf.Sin(t * 14f)) * 0.06f : 0f; // 말하는 동안 통통
        front.transform.localPosition = back.transform.localPosition = new Vector3(0, bounce, 0);
    }

    // 화면(월드) 좌표의 점이 그림의 불투명한 부분 위인지
    public bool HitTest(Vector2 world)
    {
        if (rig != null) return !hidden && rig.HitTest(world);
        var sprite = front.sprite;
        if (sprite == null) return false;
        var tex = sprite.texture;
        var local = front.transform.InverseTransformPoint(world);
        var px = local.x * 100f + tex.width * 0.5f;
        if (front.flipX) px = tex.width - px; // 뒤집혀 있으면 그림의 반대쪽 픽셀
        var py = local.y * 100f;
        if (px < 0 || py < 0 || px >= tex.width || py >= tex.height) return false;
        return tex.GetPixel((int)px, (int)py).a > 0.3f;
    }

    // 그림 크기(월드). 몸 프레임 352×400px, 상반신 512px. 100px = 1유닛
    public float Height => rig != null ? rig.Height : (HasBody ? 4f : 5.12f) * baseScale.y;
    public float Width => rig != null ? rig.Width : (HasBody ? 3.52f : 5.12f) * baseScale.x;
    // 피벗(발)에서 벽 프레임의 벽까지 거리(월드). 상반신 모드에서는 몸 폭의 절반쯤
    // 매달렸을 때 발에서 손끝까지 높이(월드). 매달린 그림의 손이 그림 아래에서 약 355px
    public float HangReach => rig != null ? rig.HangReach : HasBody ? 3.55f * baseScale.y : Height * 0.9f;
    public float WallOffset => rig != null ? rig.WallOffset : HasBody ? WallOffsetPx / 100f * baseScale.x : Width * 0.3f;
    // 말풍선을 띄울 머리 위 위치(월드)
    public Vector3 HeadTop => rig != null ? new Vector3(transform.position.x, rig.HeadTopY + 0.05f, 0) : transform.position + new Vector3(0, Height * (Pose == "sit" ? 0.9f : 0.98f), 0);

    // 바라보는 방향(-1 왼쪽, 1 오른쪽). 몸 프레임은 방향별 그림을 고르고, 상반신은 정면이라 뒤집기만 한다
    public void Face(int dir)
    {
        if (dir == 0) return;
        facing = dir;
        rig?.Face(dir);
        front.flipX = back.flipX = !HasBody && dir < 0;
    }
    public int Facing => facing;

    // 순간이동: 흩어지면(true) 안 보이고, 모이면(false) 다시 보인다. 노이는 잡음 조각이 터진다
    public void Glitch(bool vanish)
    {
        noise?.Burst(vanish ? 60 : 45);
        hidden = vanish;
        if (!vanish) fade = 1f;
    }

    bool hidden, suppressed;
    // 전체화면 앱 앞에서는 통째로 숨는다
    public void SetSuppressed(bool on) => suppressed = on;

    void LateUpdate()
    {
        var show = !hidden && !suppressed;
        if (rig != null) rig.SetVisible(show); else front.enabled = back.enabled = show;
        noise?.SetVisible(!suppressed);
    }
}
