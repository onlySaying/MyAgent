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
        ["run"] = (new[] { "run1", "run2", "run3", "run4" }, 12),
        ["jump"] = (new[] { "jump1", "jump2" }, 9),
        ["poke_head"] = (new[] { "pokehead1", "pokehead2" }, 7),
        ["poke_body"] = (new[] { "pokebody1", "pokebody2" }, 7),
        ["pet"] = (new[] { "pet1" }, 0),
        ["pet_release"] = (new[] { "pet2" }, 0),
        ["teleport_out"] = (new[] { "warpout1", "warpout2" }, 9),
        ["teleport_in"] = (new[] { "warpin1", "warpin2" }, 7),
        ["doze"] = (new[] { "doze1", "doze2" }, 1.25f),
        ["sit"] = (new[] { "sit" }, 0),
        ["hang"] = (new[] { "hang" }, 0), // 두 손으로 창 끝에 매달린 그림
        ["flail"] = (new[] { "flail" }, 0),
        ["lifted"] = (new[] { "droop" }, 0), // 옷덜미가 잡혀 들린 그림(파일 이름은 droop으로 잘랐다)
        ["cling"] = (new[] { "cling1", "cling2" }, 1.5f),
        ["climb"] = (new[] { "wallclimb1", "wallclimb2", "wallclimb3", "wallclimb4" }, 6),
        ["stumble"] = (new[] { "stumble" }, 0),
        ["wake"] = (new[] { "wake" }, 0),
        ["glance"] = (new[] { "glance" }, 0),
        ["wall_release"] = (new[] { "wallrelease" }, 0),
        ["dance"] = (new[] { "dance1", "dance2" }, 5),
        ["turn"] = (new[] { "stand" }, 0),
        ["read_note"] = (new[] { "readnote" }, 0),
        ["type"] = (new[] { "type1", "type2" }, 6),
        ["land"] = (new[] { "land1", "land2" }, 6), // 한 번만 재생(마지막 장에서 멈춘다)
    };
    static readonly string[] SmoothWalk = { "walk1", "walkmid1", "walk2", "walkmid2",
        "walk3", "walkmid3", "walk4", "walkmid4" };
    static readonly string[] WalkTweens = { "walktween1", "walktween2", "walktween3", "walktween4",
        "walktween5", "walktween6", "walktween7", "walktween8" };
    static readonly string[] FullWalk = MakeFullWalk();
    static readonly string[] SteadyWalk = System.Array.ConvertAll(
        new[] { 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16 }, i => $"steadywalk{i}");
    static readonly string[] Stride = System.Array.ConvertAll(
        System.Linq.Enumerable.ToArray(System.Linq.Enumerable.Range(1,8)), i => $"stride{i:D2}");
    static readonly string[] WallReach = System.Array.ConvertAll(
        System.Linq.Enumerable.ToArray(System.Linq.Enumerable.Range(1,8)), i => $"wallreach{i:D2}");
    readonly HashSet<string> strideDirections = new();
    readonly HashSet<string> reachDirections = new();
    public const float DanceSeconds = 6.9f;
    // Millisecond cues from the reference animation. Each cue selects a zero-based sprite.
    static readonly (int ms, int frame)[] DanceCues = {
        (0,0),(160,1),(300,2),(430,3),(660,4),(800,6),(930,7),(1060,8),(1200,9),(1360,10),(1460,11),
        (1600,16),(1760,17),(1930,18),(2150,20),(2300,19),(2450,18),(2600,17),(2830,21),(3000,22),
        (3130,23),(3300,24),(3500,25),(3650,26),(3860,27),(4100,24),(4300,25),(4460,27),(4660,28),
        (4900,24),(5050,25),(5200,30),(5350,31),(5500,32),(5700,33),(5900,34),(6100,30),(6200,31),
        (6400,32),(6600,34),(6750,35)
    };

    static readonly string[] SwayDance = System.Array.ConvertAll(
        System.Linq.Enumerable.ToArray(System.Linq.Enumerable.Range(1, 36)), i => $"swaydance{i:D2}");
    static readonly string[] FullClimb = { "wallclimb1", "walltween1", "wallclimb2", "walltween2",
        "wallclimb3", "walltween3", "wallclimb4", "walltween4" };

    static string[] MakeFullWalk()
    {
        var frames = new string[SmoothWalk.Length * 2];
        for (var i = 0; i < SmoothWalk.Length; i++)
        {
            frames[2 * i] = SmoothWalk[i];
            frames[2 * i + 1] = WalkTweens[i];
        }
        return frames;
    }

    static readonly HashSet<string> Once = new() { "land", "jump", "doze", "poke_head", "poke_body", "pet", "teleport_out", "teleport_in" };
    static readonly string[] ExtraFrames = { "run1", "run2", "run3", "run4", "jump1", "jump2", "doze1", "doze2", "wallclimb1", "wallclimb2", "wallclimb3", "wallclimb4", "pokehead1", "pokehead2", "pokebody1", "pokebody2", "pet1", "pet2", "warpout1", "warpout2", "warpin1", "warpin2", "stumble", "wake", "glance", "wallrelease", "dance1", "dance2", "talkstandclosed", "talkstandopen", "talksitclosed", "talksitopen", "readnote", "type1", "type2", "walkmid1", "walkmid2", "walkmid3", "walkmid4" };
    // 벽 프레임은 칸의 한쪽(벽)에 붙어 그려져 있다: 피벗에서 벽까지 약 145px(cut-sprites.py의 결과)
    // Start times within each weight transfer, taken from the approved 16-cel GIF.
    static readonly int[] RearClimbCueMs = { 0, 130, 230, 330, 470, 590, 690, 800 };
    const int RearClimbHalfMs = 970;
    readonly Sprite[] rearClimb = new Sprite[16];
    public bool HasRearClimb { get; private set; }
    public float ClimbElapsed { get; set; }
    // The registered artwork rises by this many source pixels in one complete cycle.
    // Match the standing sprites' apparent size without resizing individual crouching frames.
    float RearSpriteScale => Id == "noi" ? 1.36f : 1.28f;
    float RearCycleHeight => (Id == "noi" ? 103.2f : 166.84f) * RearSpriteScale / 100f;
    public float ClimbClearance => HasRearClimb ? Height * RearSpriteScale : Height;
    public float RearClimbSpeed => RearCycleHeight * baseScale.y / (RearClimbHalfMs * .002f);
    bool ShowingRearClimb => HasRearClimb && (Pose is "climb" or "cling" or "wall_release");
    float rearFrameYOffset;

    const float WallOffsetPx = 145f;

    public string Id { get; private set; }
    public string Expression { get; private set; } = "neutral";
    public string Pose { get; private set; } = "stand";
    public bool HasBody { get; private set; }
    public bool MouthOpen { get; set; }
    public bool VoiceActive { get; set; }

    readonly Dictionary<string, Sprite> faces = new();
    readonly Dictionary<string, Texture2D> faceTex = new();
    readonly Dictionary<string, Sprite> body = new(); // "walk1_r" 같은 키
    readonly Dictionary<Sprite, float> wallContacts = new();
    readonly Dictionary<string, Sprite> frontFacing = new();
    bool hasSwayDance;
    readonly HashSet<string> smoothWalkDirections = new();
    readonly HashSet<string> fullWalkDirections = new();
    readonly HashSet<string> steadyWalkDirections = new();
    readonly HashSet<string> fullClimbDirections = new();
    SpriteRenderer front, back, mouthOverlay; // 상반신 모드: back = 바뀌기 전 표정(사라지는 중), front = 새 표정. 몸 모드: front만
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
        c.mouthOverlay = c.MakeRenderer("mouthOverlay", order + 2);
        c.mouthOverlay.transform.SetParent(c.front.transform, false);
        c.Load();
        c.SetExpression("neutral", instant: true);
        c.ShowPose();
        c.noise = NoiseParticles.Create(go.transform, order + 3, c.HasBody ? 2.9f : 3.0f, ambient: id == "noi");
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

    static Texture2D ReadPng(string path, bool minify = false)
    {
        var tex = new Texture2D(2, 2, TextureFormat.RGBA32, minify) { filterMode = minify ? FilterMode.Trilinear : FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp };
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
        var layers = new[] { BodyFrames, ExtraFrames, WalkTweens, SteadyWalk, FullClimb, Stride, WallReach, new[] { "walkmouth" } };
        foreach (var f in new HashSet<string>(System.Linq.Enumerable.SelectMany(layers, layer => layer)))
            foreach (var d in new[] { "r", "l" })
            {
                var path = Path.Combine(dir, "body", $"{Id}_{f}_{d}.png");
                if (!File.Exists(path)) { if (System.Array.IndexOf(BodyFrames, f) >= 0) missing++; continue; }
                var tex = ReadPng(path, f == "stand" || f.StartsWith("stride") || f.StartsWith("talkstand"));
                var sprite = Sprite.Create(tex, new Rect(0, 0, tex.width, tex.height), new Vector2(0.5f, 0f), 100f);
                body[$"{f}_{d}"] = sprite;
                if (f.StartsWith("wallreach") || f.StartsWith("wallclimb") || f.StartsWith("walltween") || f.StartsWith("climb") || f.StartsWith("cling") || f == "wallrelease")
                    wallContacts[sprite] = FindWallContact(tex, d == "r" ? 1 : -1);
            }
        foreach (var d in new[] { "r", "l" })
        {
            if (System.Array.TrueForAll(Stride, frame => body.ContainsKey($"{frame}_{d}"))) strideDirections.Add(d);
            if (System.Array.TrueForAll(WallReach, frame => body.ContainsKey($"{frame}_{d}"))) reachDirections.Add(d);
            if (System.Array.TrueForAll(SteadyWalk, frame => body.ContainsKey($"{frame}_{d}")))
                steadyWalkDirections.Add(d);
            if (System.Array.TrueForAll(FullClimb, frame => body.ContainsKey($"{frame}_{d}")))
                fullClimbDirections.Add(d);
            if (!System.Array.TrueForAll(SmoothWalk, frame => body.ContainsKey($"{frame}_{d}"))) continue;
            smoothWalkDirections.Add(d);
            if (System.Array.TrueForAll(WalkTweens, frame => body.ContainsKey($"{frame}_{d}")))
                fullWalkDirections.Add(d);
        }
        foreach (var f in System.Linq.Enumerable.Append(SwayDance, "turnfront"))
        {
            var path = Path.Combine(dir, "body", $"{Id}_{f}.png");
            if (!File.Exists(path)) continue;
            var tex = ReadPng(path);
            frontFacing[f] = Sprite.Create(tex, new Rect(0, 0, tex.width, tex.height), new Vector2(0.5f, 0f), 100f);
        }
        for (int i = 0; i < rearClimb.Length; i++)
        {
            string name = $"rearclimb{i + 1:D2}";
            var path = Path.Combine(dir, "body", $"{Id}_{name}.png");
            if (!File.Exists(path)) continue;
            var tex = ReadPng(path, minify: true);
            var sprite = Sprite.Create(tex, new Rect(0, 0, tex.width, tex.height), new Vector2(.5f, 0), 100f);
            sprite.name = name;
            rearClimb[i] = sprite;
        }
        HasRearClimb = System.Array.TrueForAll(rearClimb, sprite => sprite != null);
        hasSwayDance = System.Array.TrueForAll(SwayDance, frontFacing.ContainsKey);
        Debug.Log($"[Mascot] {Id}: turn={frontFacing.ContainsKey("turnfront")}, dance={frontFacing.Keys.Count - (frontFacing.ContainsKey("turnfront") ? 1 : 0)}, climbDirections={fullClimbDirections.Count}");
        HasBody = missing == 0;
        if (!HasBody) Debug.LogWarning($"[Mascot] {Id}: 몸 프레임 {missing}장 없음 → 상반신 그림으로 표시");
    }

    static float FindWallContact(Texture2D tex, int direction)
    {
        var pixels = tex.GetPixels32();
        var outer = -1;
        var from = direction > 0 ? tex.width - 1 : 0;
        for (var x = from; x >= 0 && x < tex.width; x -= direction)
        {
            var opaque = 0;
            var hand = 0;
            for (var y = 0; y < tex.height; y++)
            {
                var color = pixels[y * tex.width + x];
                if (color.a < 170) continue;
                opaque++;
                if (y >= tex.height * 0.42f && color.r > 170 && color.g > 128
                    && color.r > color.g + 8 && color.g > color.b + 5) hand++;
            }
            if (outer < 0 && opaque >= 4) outer = x;
            if (outer < 0) continue;
            if (Mathf.Abs(x - outer) > 26) break;
            if (hand >= 5) return (x + 0.5f - tex.width * 0.5f) / 100f;
        }
        return outer < 0 ? direction * WallOffsetPx / 100f : (outer + 0.5f - tex.width * 0.5f) / 100f;
    }

    public void SetExpression(string e, bool instant = false)
    {
        if (!faces.ContainsKey(e)) e = "neutral";
        LastExpressionAt = Time.time;
        if (e == Expression && !instant) return;
        Expression = e;
        noise?.SetMood(e);
        if (HasBody) return; // 몸 모드: 표정은 Portrait로(말풍선 옆)
        back.sprite = front.sprite;
        front.sprite = faces.TryGetValue(e, out var s) ? s : null;
        fade = instant ? 1f : 0f;
    }

    // 말풍선 옆에 그릴 지금 표정의 상반신 그림(몸 모드에서만 의미가 있다)
    public Texture2D Portrait
    {
        get
        {
            if (!HasBody) return null;
            if (VoiceActive)
            {
                var mouth = MouthOpen ? "open" : "closed";
                if (body.TryGetValue($"talkstand{mouth}_{(facing < 0 ? "l" : "r")}", out var sprite))
                    return sprite.texture;
            }
            return faceTex.TryGetValue(Expression, out var face) ? face : null;
        }
    }

    // 동작을 바꾼다(같은 동작이면 프레임을 이어서)
    public void SetPose(string pose, bool restart = false)
    {
        if (!Poses.ContainsKey(pose)) pose = "stand";
        if (pose == Pose && !restart) return;
        var now = Time.time;
        if (!restart && (Pose is "walk" or "run") && (pose is "walk" or "run"))
        {
            var before = Poses[Pose];
            var after = Poses[pose];
            var cycle = Mathf.Repeat((now - poseStarted) * before.fps / before.frames.Length, 1f);
            poseStarted = now - cycle * after.frames.Length / after.fps;
        }
        else poseStarted = now;
        Pose = pose;
    }

    void ShowPose()
    {
        mouthOverlay.sprite = null;
        if (!HasBody) return;
        if (ShowingRearClimb)
        {
            float cycleMs = Mathf.Repeat(ClimbElapsed * 1000f, 2 * RearClimbHalfMs);
            int half = cycleMs >= RearClimbHalfMs ? 1 : 0;
            float ms = cycleMs - half * RearClimbHalfMs;
            int cue = RearClimbCueMs.Length - 1;
            while (cue > 0 && ms < RearClimbCueMs[cue]) cue--;
            front.sprite = rearClimb[half * RearClimbCueMs.Length + cue];
            // The root travels continuously. Hold the drawn support foot on its ledge until the next cel.
            rearFrameYOffset = -(ms - RearClimbCueMs[cue]) * RearCycleHeight / (2 * RearClimbHalfMs);
            return;
        }
        if (Pose == "turn" && frontFacing.TryGetValue("turnfront", out var center))
        {
            front.sprite = center;
            return;
        }
        if (Pose == "dance" && hasSwayDance)
        {
            var elapsedMs = (Time.time - poseStarted) * 1000f;
            var cue = DanceCues.Length - 1;
            while (cue > 0 && elapsedMs < DanceCues[cue].ms) cue--;
            var frame = DanceCues[cue].frame;
            front.sprite = frontFacing[SwayDance[frame]];
            return;
        }
        var (frames, fps) = Poses[Pose];
        var dir = facing < 0 ? "l" : "r";
        if (Pose == "walk")
        {
            if (strideDirections.Contains(dir) || steadyWalkDirections.Contains(dir))
            {
                (frames, fps) = strideDirections.Contains(dir) ? (Stride, 10) : (SteadyWalk, 20);
                if (VoiceActive && MouthOpen && body.TryGetValue($"walkmouth_{dir}", out var lips))
                    mouthOverlay.sprite = lips;
            }
            else if (fullWalkDirections.Contains(dir)) (frames, fps) = (FullWalk, fps * 4);
            else if (smoothWalkDirections.Contains(dir)) (frames, fps) = (SmoothWalk, fps * 2);
        }
        if (Pose == "climb")
        {
            if (reachDirections.Contains(dir)) (frames, fps) = (WallReach, 12);
            else if (fullClimbDirections.Contains(dir)) (frames, fps) = (FullClimb, fps * 2);
            else if (!body.ContainsKey($"wallclimb4_{dir}")) (frames, fps) = (new[] { "climb1", "climb2" }, 4);
        }
        var step = fps <= 0 ? 0 : (int)((Time.time - poseStarted) * fps);
        if (VoiceActive && (Pose is "stand" or "sit"))
        {
            var talk = Pose == "sit" ? "talksit" : "talkstand";
            var mouth = MouthOpen ? "open" : "closed";
            if (body.TryGetValue($"{talk}{mouth}_{dir}", out var talkingSprite))
            {
                front.sprite = talkingSprite;
                return;
            }
        }
        var i = Once.Contains(Pose) ? Mathf.Min(step, frames.Length - 1) : step % frames.Length;
        if (!body.TryGetValue($"{frames[i]}_{dir}", out var sprite))
        {
            var fallback = Pose switch { "run" => $"walk{i + 1}", "doze" => "sit", "jump" => "flail", "wall_release" => "cling1", "type" => "sit", _ => "stand" };
            body.TryGetValue($"{fallback}_{dir}", out sprite);
        }
        front.sprite = sprite;
    }

    public void Talk(float seconds = 0.35f) => talkUntil = Mathf.Max(talkUntil, Time.time + seconds);
    public bool IsTalking => Time.time < talkUntil;

    void Update()
    {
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
        var still = Pose is "stand" or "sit" or "doze";
        var breath = Pose == "pet" ? 1f - 0.055f * Mathf.Sin(Mathf.Clamp01((t - poseStarted) / 0.12f) * Mathf.PI * 0.5f)
            : still ? 1f + 0.008f * Mathf.Sin(t * 1.6f + breathPhase) : 1f; // 숨쉬기(움직일 때는 프레임이 대신한다)
        transform.localScale = new Vector3(baseScale.x, baseScale.y * breath, baseScale.z);
        var bounce = IsTalking && !VoiceActive && still ? Mathf.Abs(Mathf.Sin(t * 14f)) * 0.06f : 0f; // 말하는 동안 통통
        if (Pose == "dance" && !hasSwayDance) bounce = Mathf.Abs(Mathf.Sin((t - poseStarted) * Mathf.PI * 5f)) * 0.055f;
        front.transform.localRotation = Pose == "dance" && !hasSwayDance
            ? Quaternion.Euler(0, 0, Mathf.Sin((t - poseStarted) * Mathf.PI * 5f) * 5f) : Quaternion.identity;
        front.transform.localScale = ShowingRearClimb ? Vector3.one * RearSpriteScale : Vector3.one;
        var wallShift = front.sprite != null && wallContacts.TryGetValue(front.sprite, out var contact)
            ? facing * WallOffsetPx / 100f - contact : 0f;
        front.transform.localPosition = new Vector3(wallShift, ShowingRearClimb ? rearFrameYOffset : bounce, 0);
        back.transform.localPosition = new Vector3(0, bounce, 0);
    }

    // 화면(월드) 좌표의 점이 그림의 불투명한 부분 위인지
    public bool HitTest(Vector2 world)
    {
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
    public float Height => (HasBody ? 4f : 5.12f) * baseScale.y;
    public float Width => (HasBody ? 3.52f : 5.12f) * baseScale.x;
    // 피벗(발)에서 벽 프레임의 벽까지 거리(월드). 상반신 모드에서는 몸 폭의 절반쯤
    // 매달렸을 때 발에서 손(창 모서리를 잡는 곳)까지 높이(월드). 캐릭터마다 매달린 그림이 달라 따로 잰다:
    // 시안은 두 손을 머리 위로 뻗어 손끝이 그림 아래에서 약 360px, 노이는 가슴 앞에서 주먹을 쥐어 약 215px.
    // 전에는 둘 다 355px로 계산해서 노이는 창 끝보다 한참 아래를 잡은 것처럼 보였다
    public float HangReach => HasBody ? (Id == "noi" ? 2.15f : 3.6f) * baseScale.y : Height * 0.9f;
    public float WallOffset => HasRearClimb ? (Id == "noi" ? 1.0073f : 1.1094f) * RearSpriteScale * baseScale.x
        : HasBody ? WallOffsetPx / 100f * baseScale.x : Width * 0.3f;
    // 말풍선을 띄울 머리 위 위치(월드)
    public Vector3 HeadTop => transform.position + new Vector3(0, Height * (Pose == "sit" ? 0.9f : 0.98f), 0);

    // 바라보는 방향(-1 왼쪽, 1 오른쪽). 몸 프레임은 방향별 그림을 고르고, 상반신은 정면이라 뒤집기만 한다
    public void Face(int dir)
    {
        if (dir == 0) return;
        facing = dir;
        front.flipX = back.flipX = !HasBody && dir < 0;
    }
    public int Facing => facing;

    // 순간이동: 흩어지면(true) 안 보이고, 모이면(false) 다시 보인다. 노이는 잡음 조각이 터진다
    public void Glitch(bool vanish)
    {
        noise?.TeleportBurst(vanish);
        hidden = vanish;
        if (!vanish) fade = 1f;
    }

    bool hidden, suppressed;
    // 전체화면 앱 앞에서는 통째로 숨는다
    public void SetSuppressed(bool on) => suppressed = on;

    void LateUpdate()
    {
        var show = !hidden && !suppressed;
        front.enabled = back.enabled = mouthOverlay.enabled = show;
        noise?.SetVisible(!suppressed && Pose is not ("walk" or "climb" or "cling" or "wall_release"));
    }
}
