using System.Collections.Generic;
using System.IO;
using UnityEngine;

// 캐릭터 한 명(노이 또는 시안)입니다.
//   - 표정 그림은 실행할 때 StreamingAssets/characters/{id}_{표정}.png에서 읽는다(그림을 바꿔도 다시 빌드할 필요 없음)
//   - 표정을 바꿀 때 0.18초 겹쳐 바꾼다(그림끼리 얼굴 주변만 달라서 거의 안 튄다)
//   - 숨쉬기(아주 살짝 위아래), 말하는 동안 통통 튀기
//   - 클릭 판정은 그림의 투명도로 한다. 캐릭터 옆 빈 곳은 뒤의 창으로 클릭이 통과해야 하기 때문
public sealed class Character : MonoBehaviour
{
    public static readonly string[] Expressions =
        { "neutral", "happy", "sulky", "surprised", "flustered", "worried", "shocked", "mischief", "proud", "sleepy" };

    public string Id { get; private set; }
    public string Expression { get; private set; } = "neutral";

    readonly Dictionary<string, Sprite> sprites = new();
    readonly Dictionary<string, Texture2D> textures = new();
    SpriteRenderer front, back; // back: 바뀌기 전 표정(사라지는 중), front: 새 표정
    float fade = 1f;
    float talkUntil;
    float breathPhase;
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
        c.SetExpression("neutral", instant: true);
        if (id == "noi") c.noise = NoiseParticles.Create(go.transform, order + 2); // 노이의 잡음(글리치 픽셀)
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

    void Load()
    {
        var dir = Path.Combine(Application.streamingAssetsPath, "characters");
        foreach (var e in Expressions)
        {
            var path = Path.Combine(dir, $"{Id}_{e}.png");
            if (!File.Exists(path)) { Debug.LogWarning($"[Mascot] 그림 없음: {path}"); continue; }
            var tex = new Texture2D(2, 2, TextureFormat.RGBA32, false) { filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp };
            tex.LoadImage(File.ReadAllBytes(path)); // 읽을 수 있는 텍스처라 클릭 판정에 픽셀을 쓸 수 있다
            textures[e] = tex;
            // 피벗은 아래 가운데: 발(허리 아래 잘린 곳)을 기준으로 놓는다. 100픽셀 = 1유닛
            sprites[e] = Sprite.Create(tex, new Rect(0, 0, tex.width, tex.height), new Vector2(0.5f, 0f), 100f);
        }
    }

    public void SetExpression(string e, bool instant = false)
    {
        if (!sprites.ContainsKey(e)) e = "neutral";
        LastExpressionAt = Time.time;
        if (e == Expression && !instant) return;
        back.sprite = front.sprite;
        front.sprite = sprites.TryGetValue(e, out var s) ? s : null;
        Expression = e;
        fade = instant ? 1f : 0f;
        noise?.SetMood(e);
    }

    public void Talk(float seconds = 0.35f) => talkUntil = Mathf.Max(talkUntil, Time.time + seconds);
    public bool IsTalking => Time.time < talkUntil;

    void Update()
    {
        if (fade < 1f) fade = Mathf.Min(1f, fade + Time.deltaTime / 0.18f);
        front.color = new Color(1, 1, 1, fade);
        back.color = new Color(1, 1, 1, 1f - fade);

        var t = Time.time;
        var breath = 1f + 0.008f * Mathf.Sin(t * 1.6f + breathPhase); // 숨쉬기
        transform.localScale = new Vector3(baseScale.x, baseScale.y * breath, baseScale.z);
        var bounce = IsTalking ? Mathf.Abs(Mathf.Sin(t * 14f)) * 0.06f : 0f; // 말하는 동안 통통
        front.transform.localPosition = back.transform.localPosition = new Vector3(0, bounce, 0);
    }

    // 화면(월드) 좌표의 점이 그림의 불투명한 부분 위인지
    public bool HitTest(Vector2 world)
    {
        if (front.sprite == null || !textures.TryGetValue(Expression, out var tex)) return false;
        var local = front.transform.InverseTransformPoint(world);
        var px = local.x * 100f + tex.width * 0.5f;
        if (front.flipX) px = tex.width - px; // 뒤집혀 있으면 그림의 반대쪽 픽셀
        var py = local.y * 100f;
        if (px < 0 || py < 0 || px >= tex.width || py >= tex.height) return false;
        return tex.GetPixel((int)px, (int)py).a > 0.3f;
    }

    // 말풍선을 띄울 머리 위 위치(월드)
    public Vector3 HeadTop => transform.position + new Vector3(0, Height * 0.98f, 0);
    public float Height => 5.12f * transform.lossyScale.y; // 그림 512px = 5.12유닛
    public float Width => 5.12f * transform.lossyScale.x;

    // 바라보는 방향(-1 왼쪽, 1 오른쪽). 그림은 정면이라 살짝 뒤집기만 한다
    public void Face(int dir)
    {
        var flip = dir < 0;
        front.flipX = back.flipX = flip;
    }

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
        front.enabled = back.enabled = show;
        noise?.SetVisible(!suppressed);
    }
}
