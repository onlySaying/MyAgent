using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;
using UnityEngine;

// 부품(컷아웃) 리그로 그리는 몸입니다. StreamingAssets/characters/rig/{id}/에서 부품 PNG와 rig.json을 읽는다.
//   - rig.json: 뼈마다 부품 그림, 부모, 붙는 점(at), 도는 점(pivot), 배율, 그리는 순서(z). scripts/rig-preview.py와 같은 계산
//   - 동작은 그림 프레임이 아니라 관절 각도로 만든다. 동작이 바뀌면 각도를 0.1~0.2초에 걸쳐 섞어서 툭 끊기지 않는다
//   - 표정은 머리 그림만 바꾼다(0.15초 겹쳐 바꾸기). 오른쪽/왼쪽 머리를 따로 그려 둔 것을 쓴다(머리핀이 반대로 가지 않게)
//   - 왼쪽을 볼 때는 몸 전체를 좌우로 뒤집고 머리만 왼쪽 그림으로 바꾼다
//   - 덤: 마우스 쪽으로 고개 돌리기, 움직임에 따라 몸이 늦게 따라 흔들리기(관성), 숨쉬기, 말할 때 고개 끄덕임
// 좌표: 그림 픽셀은 y가 아래로 +, 각도는 시계 방향 +. Unity는 y가 위로 +, 회전은 반시계 +라서 바꿔서 쓴다.
public sealed class RigBody : MonoBehaviour
{
    sealed class Bone
    {
        public string name, part, parent, at;
        public Vector2 pivot;            // 부품 픽셀
        public float scale;
        public int z;
        public Dictionary<string, Vector2> points = new();
        public Transform tf;             // 회전하는 관절(배율 없음)
        public SpriteRenderer sr;        // 그림(배율은 여기에만)
        public float angle, target;      // 지금 각도와 목표 각도(그림 기준 도)
    }

    readonly Dictionary<string, Bone> bones = new();
    readonly List<Bone> order = new();
    readonly Dictionary<string, Sprite> headR = new(), headL = new();
    Transform root, flip;
    SpriteRenderer headBack; // 표정을 바꿀 때 사라지는 쪽
    float headFade = 1f;
    string expression = "neutral";
    int facing = 1;
    float hipHeight;   // 서 있을 때 엉덩이(몸통 피벗) 높이(리그 유닛)
    float rootY, rootYTarget, lean, leanTarget;
    Vector2 lastPos, vel, sway;
    float phase;       // 걷기 주기
    string pose = "stand";
    float poseStarted;
    public Vector2? LookAt;
    public bool Talking;
    public float Height { get; private set; }  // 월드(서 있을 때)
    public float Width { get; private set; }
    public float HangReach { get; private set; }
    public float WallOffset { get; private set; }
    public Transform Head => bones["head"].tf;
    public float DisplayScale { get; private set; } = 0.32f;

    public static RigBody TryCreate(string id, Transform parent, int baseOrder)
    {
        var dir = Path.Combine(Application.streamingAssetsPath, "characters", "rig", id);
        var json = Path.Combine(dir, "rig.json");
        if (!File.Exists(json)) return null;
        var go = new GameObject("rig");
        go.transform.SetParent(parent, false);
        var r = go.AddComponent<RigBody>();
        try { r.Build(dir, JObject.Parse(File.ReadAllText(json)), baseOrder); }
        catch (Exception e) { Debug.LogWarning($"[Mascot] {id} 리그를 못 읽음: {e.Message}"); Destroy(go); return null; }
        return r;
    }

    static Sprite LoadSprite(string path, Vector2 pivotPx, out Texture2D tex)
    {
        tex = new Texture2D(2, 2, TextureFormat.RGBA32, false) { filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp };
        tex.LoadImage(File.ReadAllBytes(path));
        // Unity 스프라이트의 피벗은 왼쪽 아래 기준 0~1
        var pivot = new Vector2(pivotPx.x / tex.width, 1f - pivotPx.y / tex.height);
        return Sprite.Create(tex, new Rect(0, 0, tex.width, tex.height), pivot, 100f);
    }

    static Vector2 V(JToken t) => new((float)t[0], (float)t[1]);

    void Build(string dir, JObject rig, int baseOrder)
    {
        DisplayScale = (float?)rig["displayScale"] ?? 0.32f;
        flip = new GameObject("flip").transform; // 왼쪽을 볼 때 x를 -1로
        flip.SetParent(transform, false);
        root = new GameObject("root").transform; // 엉덩이 높이로 올린다
        root.SetParent(flip, false);
        foreach (var t in rig["bones"]!)
        {
            var b = new Bone
            {
                name = (string)t["name"], part = (string)t["part"], parent = (string)t["parent"] ?? "", at = (string)t["at"] ?? "",
                pivot = V(t["pivot"]), scale = (float)t["scale"], z = (int)t["z"],
                angle = (float?)t["angle"] ?? 0f,
            };
            if (t["points"] is JObject pts) foreach (var p in pts) b.points[p.Key] = V(p.Value);
            b.target = b.angle;
            bones[b.name] = b;
            order.Add(b);
        }
        // 머리 그림(표정 × 방향). 왼쪽 머리는 오른쪽 머리를 좌우로 뒤집은 자리에 그려져 있으니 피벗도 뒤집어 계산한다
        var crop = JObject.Parse(File.ReadAllText(Path.Combine(dir, "crop.json")));
        var cr = crop["head_r"]!; var cl = crop["head_l"]!;
        var hb = bones["head"];
        var cellX = (float)cr[0] + hb.pivot.x;           // 칸 안에서 목의 x
        var pivotL = new Vector2(320f - cellX - (float)cl[0], (float)cr[1] + hb.pivot.y - (float)cl[1]);
        foreach (var e in Character.Expressions)
        {
            var pr = Path.Combine(dir, $"head_{e}_r.png");
            var pl = Path.Combine(dir, $"head_{e}_l.png");
            if (File.Exists(pr)) headR[e] = LoadSprite(pr, hb.pivot, out _);
            if (File.Exists(pl)) headL[e] = LoadSprite(pl, pivotL, out _);
        }
        foreach (var b in order)
        {
            b.tf = new GameObject(b.name).transform;
            var img = new GameObject("img");
            img.transform.SetParent(b.tf, false);
            img.transform.localScale = Vector3.one * b.scale;
            b.sr = img.AddComponent<SpriteRenderer>();
            b.sr.sortingOrder = baseOrder + b.z;
            if (b.part != "head") b.sr.sprite = LoadSprite(Path.Combine(dir, b.part + ".png"), b.pivot, out _);
        }
        foreach (var b in order)
        {
            if (b.parent.Length == 0) { b.tf.SetParent(root, false); continue; }
            var p = bones[b.parent];
            b.tf.SetParent(p.tf, false);
            var q = p.points[b.at] - p.pivot;            // 부모 피벗에서 붙는 점까지(그림 픽셀)
            b.tf.localPosition = new Vector3(q.x * p.scale / 100f, -q.y * p.scale / 100f, 0);
        }
        // 표정 겹쳐 바꾸기용 두 번째 머리
        var back = new GameObject("img-back");
        back.transform.SetParent(hb.tf, false);
        back.transform.localScale = Vector3.one * hb.scale;
        headBack = back.AddComponent<SpriteRenderer>();
        headBack.sortingOrder = hb.sr.sortingOrder - 1;
        transform.localScale = Vector3.one * DisplayScale;
        Measure();
        SetExpression("neutral", true);
    }

    // 서 있을 때 키·폭, 매달릴 때 손 높이, 벽 탈 때 손이 닿는 거리를 잰다(Body가 위치를 정할 때 쓴다)
    void Measure()
    {
        ApplyPose("stand", 0, true); Snap();
        root.localPosition = Vector3.zero;
        var b = Bounds();
        hipHeight = -b.min.y / DisplayScale;             // 엉덩이를 0에 둘 때 발이 얼마나 아래인지
        root.localPosition = new Vector3(0, hipHeight, 0);
        b = Bounds();
        Height = b.size.y; Width = b.size.x;
        ApplyPose("hang", 0, true); Snap();
        HangReach = Mathf.Max(bones["hand1"].sr.bounds.max.y, bones["hand2"].sr.bounds.max.y) - transform.position.y;
        ApplyPose("climb", 0, true); Snap();
        WallOffset = Mathf.Max(bones["hand1"].sr.bounds.max.x, bones["hand2"].sr.bounds.max.x) - transform.position.x;
        ApplyPose("stand", 0, true); Snap();
        rootY = rootYTarget = 0;
    }

    Bounds Bounds()
    {
        var b = new Bounds(transform.position, Vector3.zero);
        var first = true;
        foreach (var x in order)
        {
            if (x.sr.sprite == null) continue;
            if (first) { b = x.sr.bounds; first = false; } else b.Encapsulate(x.sr.bounds);
        }
        if (bones["head"].sr.sprite != null) b.Encapsulate(bones["head"].sr.bounds);
        return b;
    }

    public void SetExpression(string e, bool instant = false)
    {
        var set = facing < 0 ? headL : headR;
        if (!set.ContainsKey(e)) e = "neutral";
        var hb = bones["head"];
        headBack.sprite = instant ? null : hb.sr.sprite;
        headBack.flipX = hb.sr.flipX;
        headBack.transform.localScale = hb.sr.transform.localScale;
        hb.sr.sprite = set.TryGetValue(e, out var s) ? s : null;
        expression = e;
        headFade = instant ? 1f : 0f;
    }

    public void Face(int dir)
    {
        if (dir == 0 || dir == facing) return;
        facing = dir;
        flip.localScale = new Vector3(dir, 1, 1);
        // 몸을 뒤집었으니 머리 그림은 한 번 더 뒤집어(= 원래대로) 왼쪽 머리 그림을 쓴다
        var hb = bones["head"];
        hb.sr.transform.localScale = new Vector3(dir * hb.scale, hb.scale, 1);
        SetExpression(expression, true);
    }

    public void SetPose(string p)
    {
        if (p == pose) return;
        pose = p;
        poseStarted = Time.time;
    }

    // ── 동작: 뼈마다 목표 각도(그림 기준 도. +는 시계 방향 = 오른쪽을 볼 때 팔다리 끝이 뒤로) ──
    void ApplyPose(string p, float t, bool instant)
    {
        foreach (var b in order) b.target = 0;
        var breath = Mathf.Sin(t * 1.7f);
        leanTarget = 0;
        rootYTarget = 0;
        void Set(string n, float a) { if (bones.TryGetValue(n, out var b)) b.target = a; }
        switch (p)
        {
            case "walk":
            case "run":
            {
                var run = p == "run";
                var s = Mathf.Sin(phase);
                var amp = run ? 38f : 24f;
                Set("thigh1", -amp * s); Set("thigh2", amp * s);
                Set("shin1", Mathf.Max(0, s) * (run ? 60f : 35f));       // 뒤로 간 다리의 무릎이 굽는다
                Set("shin2", Mathf.Max(0, -s) * (run ? 60f : 35f));
                Set("upperarm1", amp * 0.7f * s); Set("upperarm2", -amp * 0.7f * s);
                Set("forearm1", run ? -50f : -12f); Set("forearm2", run ? -50f : -12f);
                rootYTarget = Mathf.Abs(Mathf.Cos(phase)) * (run ? 18f : 10f);  // 발을 디딜 때 살짝 위아래
                leanTarget = run ? 10f : 3f;
                Set("head", run ? -6f : -2f);
                break;
            }
            case "sit": // 바닥에 앉아 다리를 앞으로 뻗는다
                Set("thigh1", -82f); Set("thigh2", -78f);
                Set("shin1", 10f); Set("shin2", 18f);
                Set("upperarm1", 18f); Set("forearm1", -20f);
                Set("upperarm2", 22f); Set("forearm2", -15f);
                leanTarget = -4f + breath;
                break;
            case "land": // 웅크렸다 일어난다(시간이 지나면 stand로 섞여 돌아간다)
            {
                var k = Mathf.Clamp01(1f - (t - poseStarted) / 0.35f);
                Set("thigh1", -55f * k); Set("thigh2", -50f * k);
                Set("shin1", 95f * k); Set("shin2", 90f * k);
                Set("upperarm1", -40f * k); Set("upperarm2", 40f * k);
                leanTarget = 12f * k;
                break;
            }
            case "hang": // 두 손으로 위를 잡고 매달린다. 다리는 늘어져 흔들린다
                Set("upperarm1", 170f); Set("upperarm2", 175f);
                Set("forearm1", 5f); Set("forearm2", 5f);
                Set("thigh1", 5f + Mathf.Sin(t * 2.1f) * 6f); Set("thigh2", -5f + Mathf.Sin(t * 2.1f + 1f) * 6f);
                Set("shin1", 12f); Set("shin2", 8f);
                Set("head", 8f);
                break;
            case "lifted": // 옷덜미가 잡혀 들렸다: 팔다리가 축 늘어진다
                Set("upperarm1", -8f); Set("upperarm2", 8f);
                Set("forearm1", -6f); Set("forearm2", -6f);
                Set("thigh1", -10f); Set("thigh2", 6f);
                Set("shin1", 20f); Set("shin2", 25f);
                Set("head", 10f);
                break;
            case "flail": // 버둥버둥
            {
                var w = t * 16f;
                Set("upperarm1", 140f + Mathf.Sin(w) * 30f); Set("upperarm2", -140f + Mathf.Sin(w + 1.5f) * 30f);
                Set("forearm1", Mathf.Sin(w + 0.5f) * 30f); Set("forearm2", Mathf.Sin(w + 2f) * 30f);
                Set("thigh1", -30f + Mathf.Sin(w * 0.9f) * 25f); Set("thigh2", 10f + Mathf.Sin(w * 0.9f + 2f) * 25f);
                Set("shin1", 40f + Mathf.Sin(w) * 20f); Set("shin2", 50f + Mathf.Sin(w + 1f) * 20f);
                Set("head", Mathf.Sin(w * 0.5f) * 6f);
                break;
            }
            case "climb":
            case "cling": // 벽(오른쪽)을 향해 손을 뻗고 다리를 번갈아 올린다
            {
                var c = p == "climb" ? Mathf.Sin((t - poseStarted) * 5f) : 0f;
                Set("upperarm1", -130f + c * 25f); Set("upperarm2", -150f - c * 25f);
                Set("forearm1", -20f); Set("forearm2", -15f);
                Set("thigh1", -60f - c * 25f); Set("thigh2", -40f + c * 25f);
                Set("shin1", 80f); Set("shin2", 70f);
                leanTarget = 8f;
                break;
            }
            default: // stand: 팔을 살짝 벌리고 숨쉬기
                Set("upperarm1", 4f + breath * 1.5f); Set("upperarm2", -3f - breath * 1.5f);
                Set("forearm1", -4f); Set("forearm2", -3f);
                Set("thigh1", -2f); Set("thigh2", 3f);
                leanTarget = breath * 0.6f;
                break;
        }
        if (instant) foreach (var b in order) b.angle = b.target;
    }

    void Snap()
    {
        foreach (var b in order) b.tf.localRotation = Quaternion.Euler(0, 0, -b.angle);
        lean = leanTarget;
        bones["torso"].tf.localRotation = Quaternion.Euler(0, 0, -(bones["torso"].angle + lean));
    }

    void LateUpdate()
    {
        var dt = Mathf.Max(Time.deltaTime, 1e-4f);
        var t = Time.time;
        // 움직이는 속도(관성 흔들림에 쓴다)
        var pos = (Vector2)transform.position;
        vel = Vector2.Lerp(vel, (pos - lastPos) / dt, 0.3f);
        lastPos = pos;
        if (pose is "walk" or "run") phase += dt * (pose == "run" ? 14f : 7.5f);

        ApplyPose(pose, t, false);

        // 덤 움직임: 말할 때 고개 끄덕, 마우스 쪽으로 고개, 움직임에 늦게 따라오는 흔들림
        var hb = bones["head"];
        if (Talking) hb.target += Mathf.Sin(t * 12f) * 3f;
        if (LookAt is Vector2 look && pose is "stand" or "sit" or "walk")
        {
            var d = look - (Vector2)hb.tf.position;
            if (d.magnitude > 0.3f)
            {
                var ang = Mathf.Atan2(d.y, d.x * facing) * Mathf.Rad2Deg; // 앞(오른쪽)을 0으로, 위가 +
                hb.target += Mathf.Clamp(-ang * 0.25f, -14f, 14f);
            }
        }
        sway = Vector2.Lerp(sway, new Vector2(Mathf.Clamp(vel.x * facing, -20, 20), Mathf.Clamp(vel.y, -20, 20)), 1f - Mathf.Exp(-dt * 6f));
        var swing = sway.x * 1.6f; // 왼쪽→오른쪽으로 움직이면 팔다리와 머리카락이 뒤(왼쪽)로 남는다
        foreach (var n in new[] { "upperarm1", "upperarm2", "thigh1", "thigh2", "hair_back" })
            if (bones.TryGetValue(n, out var b)) b.target += swing * (n == "hair_back" ? 1.5f : 1f);
        if (pose is "lifted" or "hang") bones["torso"].target += swing * 1.2f; // 들렸을 때는 몸 전체가 흔들린다

        // 목표 각도로 부드럽게(동작 사이 전환이 여기서 섞인다)
        var k = 1f - Mathf.Exp(-dt * (pose is "flail" or "walk" or "run" ? 18f : 11f));
        foreach (var b in order)
        {
            b.angle = Mathf.LerpAngle(b.angle, b.target, k);
            b.tf.localRotation = Quaternion.Euler(0, 0, -b.angle);
        }
        lean = Mathf.Lerp(lean, leanTarget, k);
        bones["torso"].tf.localRotation = Quaternion.Euler(0, 0, -(bones["torso"].angle + lean));
        rootY = Mathf.Lerp(rootY, rootYTarget, k);

        // 땅에 닿는 동작은 가장 낮은 곳이 발 위치(0)에 오게 몸 높이를 맞춘다(앉기·웅크리기에서 몸이 떠 있거나 묻히지 않게)
        root.localPosition = new Vector3(0, hipHeight + rootY, 0);
        if (pose is "stand" or "walk" or "run" or "sit" or "land")
        {
            var low = float.MaxValue;
            foreach (var b in order) if (b.sr.sprite != null && b.name != "hair_back") low = Mathf.Min(low, b.sr.bounds.min.y);
            var lift = (transform.position.y - low) / DisplayScale;
            root.localPosition += new Vector3(0, lift, 0);
        }

        if (headFade < 1f) headFade = Mathf.Min(1f, headFade + dt / 0.15f);
        hb.sr.color = new Color(1, 1, 1, headFade);
        headBack.color = new Color(1, 1, 1, 1f - headFade);
    }

    public void SetVisible(bool on)
    {
        foreach (var b in order) b.sr.enabled = on;
        headBack.enabled = on;
    }

    // 점이 그림의 불투명한 부분 위인지(부품마다 확인)
    public bool HitTest(Vector2 world)
    {
        foreach (var b in order)
        {
            var s = b.sr.sprite;
            if (s == null || !b.sr.enabled) continue;
            var local = b.sr.transform.InverseTransformPoint(world);
            var px = local.x * 100f + s.pivot.x;
            var py = local.y * 100f + s.pivot.y;
            var tex = s.texture;
            if (px < 0 || py < 0 || px >= tex.width || py >= tex.height) continue;
            if (tex.GetPixel((int)px, (int)py).a > 0.3f) return true;
        }
        return false;
    }

    public float HeadTopY => bones["head"].sr.bounds.max.y;
}
