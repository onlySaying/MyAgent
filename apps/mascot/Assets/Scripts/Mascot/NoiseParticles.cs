using UnityEngine;

// 노이의 잡음(Noise) — 몸 주변으로 깨진 픽셀 조각이 흩날립니다.
// 그림에 그려 넣지 않고 파티클로 만든 이유: 표정을 바꿔도 조각이 깜빡이지 않고, 기분에 따라 세기를 바꿀 수 있다.
//   평소에는 가끔, 삐지거나 놀라거나 당황하면 확 늘어난다.
public sealed class NoiseParticles : MonoBehaviour
{
    ParticleSystem ps;
    float burstUntil;
    bool ambient;

    public static NoiseParticles Create(Transform parent, int order, float headY = 3.0f, bool ambient = true)
    {
        var go = new GameObject("noise");
        go.transform.SetParent(parent, false);
        go.transform.localPosition = new Vector3(0, headY, 0); // 어깨~머리 높이(상반신 그림 3.0, SD 몸 그림 2.7유닛)
        var n = go.AddComponent<NoiseParticles>();
        n.ambient = ambient;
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

        SetRate(ambient ? 3f : 0f);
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
        if (ambient && strong) burstUntil = Time.time + 1.8f;
    }

    public void TeleportBurst(bool departing)
    {
        // 몸과 가까운 세로 띠에 밝은 사각 픽셀을 모은다. 월드 좌표라 출발점의 조각은 남는다.
        var origin = transform.parent;
        var tint = ambient ? new Color(1f, 0.39f, 0.67f) : new Color(0.29f, 0.9f, 0.94f);
        for (var i = 0; i < 68; i++)
        {
            var x = Random.Range(-0.48f, 0.48f);
            var y = Random.Range(0.62f, 3.45f);
            var spark = i % 5 == 0;
            var streak = !spark && i % 3 == 0;
            var localVelocity = departing
                ? new Vector3(x * 1.8f, Random.Range(-0.3f, 0.8f), 0)
                : new Vector3(-x * 1.55f, (1.9f - y) * 0.6f, 0);
            var emission = new ParticleSystem.EmitParams
            {
                position = origin.TransformPoint(new Vector3(x, y, 0)),
                velocity = origin.TransformVector(localVelocity),
                startLifetime = Random.Range(0.16f, spark ? 0.29f : 0.36f),
                startSize3D = streak ? new Vector3(0.31f, 0.043f, 1f)
                    : spark ? new Vector3(0.09f, 0.09f, 1f) : new Vector3(0.045f, 0.045f, 1f),
                startColor = spark ? Color.white : Color.Lerp(tint, Color.white, Random.Range(0f, 0.62f)),
                applyShapeToPosition = false
            };
            ps.Emit(emission, 1);
        }
    }

    public void SetVisible(bool on)
    {
        var r = GetComponent<ParticleSystemRenderer>();
        if (r.enabled != on) r.enabled = on;
    }

    void Update()
    {
        if (ps == null) return;
        SetRate(ambient ? (Time.time < burstUntil ? 40f : 3f) : 0f);
    }
}
