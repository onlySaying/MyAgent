using UnityEngine;

// 노이의 잡음(Noise) — 몸 주변으로 깨진 픽셀 조각이 흩날립니다.
// 그림에 그려 넣지 않고 파티클로 만든 이유: 표정을 바꿔도 조각이 깜빡이지 않고, 기분에 따라 세기를 바꿀 수 있다.
//   평소에는 가끔, 삐지거나 놀라거나 당황하면 확 늘어난다.
public sealed class NoiseParticles : MonoBehaviour
{
    ParticleSystem ps;
    float burstUntil;

    public static NoiseParticles Create(Transform parent, int order, float headY = 3.0f)
    {
        var go = new GameObject("noise");
        go.transform.SetParent(parent, false);
        go.transform.localPosition = new Vector3(0, headY, 0); // 어깨~머리 높이(상반신 그림 3.0, SD 몸 그림 2.7유닛)
        var n = go.AddComponent<NoiseParticles>();
        n.Build(order);
        return n;
    }

    void Build(int order)
    {
        ps = gameObject.AddComponent<ParticleSystem>();
        ps.Stop(true, ParticleSystemStopBehavior.StopEmittingAndClear);

        var main = ps.main;
        main.loop = true;
        main.startLifetime = new ParticleSystem.MinMaxCurve(0.35f, 0.9f);
        main.startSpeed = new ParticleSystem.MinMaxCurve(0.1f, 0.6f);
        main.startSize3D = true;
        main.startSizeX = new ParticleSystem.MinMaxCurve(0.06f, 0.32f); // 가로로 긴 조각(글리치 막대)도 나오게
        main.startSizeY = new ParticleSystem.MinMaxCurve(0.05f, 0.09f);
        main.startSizeZ = 1f;
        main.simulationSpace = ParticleSystemSimulationSpace.World;
        main.maxParticles = 200;
        main.startColor = new ParticleSystem.MinMaxGradient(new Color(1f, 0.35f, 0.65f, 0.95f), new Color(1f, 0.78f, 0.88f, 0.9f));

        var shape = ps.shape;
        shape.shapeType = ParticleSystemShapeType.Box;
        shape.scale = new Vector3(3.6f, 2.6f, 0.1f); // 머리와 어깨 둘레

        var vel = ps.velocityOverLifetime;
        vel.enabled = true;
        vel.space = ParticleSystemSimulationSpace.Local;
        vel.x = new ParticleSystem.MinMaxCurve(-0.6f, 0.6f);
        vel.y = new ParticleSystem.MinMaxCurve(0f, 0f);
        vel.z = new ParticleSystem.MinMaxCurve(0f, 0f);

        var col = ps.colorOverLifetime;
        col.enabled = true;
        var g = new Gradient();
        g.SetKeys(new[] { new GradientColorKey(Color.white, 0), new GradientColorKey(Color.white, 1) },
                  new[] { new GradientAlphaKey(0, 0), new GradientAlphaKey(1, 0.1f), new GradientAlphaKey(1, 0.6f), new GradientAlphaKey(0, 1) });
        col.color = g;

        var r = GetComponent<ParticleSystemRenderer>();
        r.sortingOrder = order;
        var tex = new Texture2D(2, 2) { filterMode = FilterMode.Point };
        tex.SetPixels(new[] { Color.white, Color.white, Color.white, Color.white });
        tex.Apply();
        r.material = new Material(Shader.Find("Sprites/Default")) { mainTexture = tex };

        SetRate(3f);
        ps.Play();
    }

    void SetRate(float perSecond)
    {
        var em = ps.emission;
        em.rateOverTime = perSecond;
    }

    public void SetMood(string expression)
    {
        // 감정이 흔들릴수록 잡음이 커진다
        var strong = expression is "sulky" or "surprised" or "shocked" or "flustered";
        if (strong) burstUntil = Time.time + 1.8f;
    }

    public void Burst(int count)
    {
        // 순간이동할 때 몸이 조각으로 흩어지는(또는 모이는) 연출
        var shape = ps.shape;
        var old = shape.scale;
        shape.scale = new Vector3(3.2f, 4.6f, 0.1f); // 몸 전체
        ps.Emit(new ParticleSystem.EmitParams { startLifetime = 0.7f }, count);
        shape.scale = old;
    }

    public void SetVisible(bool on)
    {
        var r = GetComponent<ParticleSystemRenderer>();
        if (r.enabled != on) r.enabled = on;
    }

    void Update()
    {
        if (ps == null) return;
        SetRate(Time.time < burstUntil ? 40f : 3f);
    }
}
