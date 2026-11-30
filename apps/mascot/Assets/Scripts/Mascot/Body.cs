using System;
using UnityEngine;

// 캐릭터 한 명의 "몸"입니다. 어디에 서 있고, 어떻게 움직이는지(물리와 행동)를 맡고, 그리기는 Character가 맡습니다.
//   - 중력: 발판(창 윗변)이나 바닥(작업 표시줄 위)에 내려앉는다. 서 있던 창을 옮기면 따라가고, 창이 사라지면 떨어진다
//   - 행동: 가만히 / 걷기 / (노이) 순간이동. 몇 초마다 다음 행동을 고른다
//   - 마우스: 잡아서 끌기, 놓으면 던져진다(놓기 직전 속도), 세게 흔들면 어지러워한다, 머리를 문지르면 좋아한다
// 지금 그림은 상반신뿐이라 걷기는 미끄러지듯 보인다. 전신·부위 그림이 오면 Character만 바꾸면 된다.
public sealed class Body : MonoBehaviour
{
    public enum State { Idle, Walk, Fall, Drag, Teleport }

    public Character Look { get; private set; }
    public State Now { get; private set; } = State.Fall;
    public Vector2 Feet => transform.position;
    public bool Quiet; // 집중 모드: 돌아다니지 않는다

    const float Gravity = -32f;  // 유닛/초² (3200px/초²)
    const float WalkSpeed = 1.1f;
    float alarmUntil; // 알림 중: 바닥을 빠르게 뛰어다닌다
    Vector2 vel;
    IntPtr standingOn; // 서 있는 창(없으면 바닥)
    float standingX;   // 그 창의 왼쪽 끝 기준 위치(창이 움직이면 같이 움직이려고)
    float nextDecision;
    int walkDir = 1;
    // 끌기·흔들기
    Vector2 dragOffset, lastDragPos, dragVel;
    float shakeScore;
    int lastShakeSign;
    // 순간이동
    float teleportUntil;
    Vector2 teleportTo;
    public event Action<string> OnReaction; // "dizzy", "pet", "thrown", "landed"

    public static Body Create(string id, Vector2 at, float scale, int order)
    {
        var go = new GameObject(id + "-body");
        go.transform.position = at;
        var b = go.AddComponent<Body>();
        b.Look = Character.Create(id, go.transform, Vector3.zero, scale, order);
        b.nextDecision = Time.time + UnityEngine.Random.Range(2f, 5f);
        return b;
    }

    public bool HitTest(Vector2 world) => Now != State.Teleport && Look.HitTest(world);
    public bool OverHead(Vector2 world) => HitTest(world) && world.y > Feet.y + Look.Height * 0.62f;

    void Update()
    {
        var dt = Mathf.Min(Time.deltaTime, 0.05f);
        switch (Now)
        {
            case State.Drag: break; // MascotApp이 위치를 정한다
            case State.Teleport: UpdateTeleport(); break;
            case State.Fall: UpdateFall(dt); break;
            default: UpdateGrounded(dt); break;
        }
        shakeScore = Mathf.Max(0, shakeScore - dt * 2f);
    }

    void UpdateFall(float dt)
    {
        var p = Feet;
        vel.y += Gravity * dt;
        var next = p + vel * dt;
        // 벽(화면 옆)에 부딪히면 튕긴다
        var half = Look.Width * 0.35f;
        if (next.x < Desktop.Left + half) { next.x = Desktop.Left + half; vel.x = Mathf.Abs(vel.x) * 0.4f; }
        if (next.x > Desktop.Right - half) { next.x = Desktop.Right - half; vel.x = -Mathf.Abs(vel.x) * 0.4f; }
        // 모니터 크기가 서로 다르면 가상 화면에 아무 모니터도 없는 빈 곳이 생긴다(예: 가로 모니터 아래). 거기로는 떨어지지 않게
        var inside = Desktop.ClampToMonitors(next.x, half * 0.5f);
        if (Mathf.Abs(inside - next.x) > 0.001f && next.y < Desktop.FloorAt(inside) + 3f) { next.x = inside; vel.x = 0; }
        if (next.y > Desktop.Top - Look.Height) { next.y = Desktop.Top - Look.Height; vel.y = Mathf.Min(0, vel.y); }
        // 아래로 지나가는 발판이 있으면 착지
        if (vel.y <= 0)
        {
            var ground = Desktop.GroundBelow(next.x, p.y, out var hwnd);
            if (next.y <= ground)
            {
                next.y = ground;
                Land(hwnd, next.x, -vel.y);
            }
        }
        transform.position = next;
    }

    void Land(IntPtr hwnd, float x, float impact)
    {
        standingOn = hwnd;
        standingX = Desktop.TryGet(hwnd, out var p) ? x - p.x1 : x;
        vel = Vector2.zero;
        Now = State.Idle;
        nextDecision = Time.time + UnityEngine.Random.Range(1.5f, 4f);
        if (impact > 12f) OnReaction?.Invoke("landed"); // 세게 떨어졌다
    }

    void UpdateGrounded(float dt)
    {
        var p = Feet;
        // 서 있는 창을 따라간다. 창이 없어졌거나 최소화되면 떨어진다
        float x1, x2, y;
        if (standingOn == IntPtr.Zero)
        {
            // 바닥: 지금 x가 있는 모니터의 작업 표시줄 위. 옆 모니터 바닥이 같은 높이로 이어지면 넘어갈 수 있다
            p.x = Desktop.ClampToMonitors(p.x, Look.Width * 0.3f); // 모니터를 뺐으면 남은 화면으로 데려온다
            FloorSpan(p.x, out x1, out x2, out y);
        }
        else { x1 = Desktop.Left; x2 = Desktop.Right; y = Desktop.FloorAt(p.x); }
        if (standingOn != IntPtr.Zero)
        {
            if (!Desktop.TryGet(standingOn, out var plat)) { Fall(); return; }
            x1 = plat.x1; x2 = plat.x2; y = plat.y;
            p.x = plat.x1 + standingX;
        }
        p.y = y;

        var alarm = Time.time < alarmUntil;
        if (alarm) Now = State.Walk;
        if (Now == State.Walk && (!Quiet || alarm))
        {
            p.x += walkDir * (alarm ? WalkSpeed * 3.5f : WalkSpeed) * dt;
            if (alarm) Look.Talk(0.2f); // 뛰는 동안 통통
            Look.Face(walkDir);
            var margin = Look.Width * 0.3f;
            if (p.x < x1 + margin || p.x > x2 - margin)
            {
                if (!alarm && standingOn != IntPtr.Zero && UnityEngine.Random.value < 0.3f) { transform.position = p; vel = new Vector2(walkDir * WalkSpeed, 0); Fall(); return; } // 가끔은 그냥 뛰어내린다
                walkDir = -walkDir;
                p.x = Mathf.Clamp(p.x, x1 + margin, x2 - margin);
            }
        }
        if (standingOn != IntPtr.Zero && Desktop.TryGet(standingOn, out var pl)) standingX = p.x - pl.x1;
        transform.position = p;

        if (Time.time >= nextDecision) Decide();
    }

    static void FloorSpan(float x, out float x1, out float x2, out float y)
    {
        var fl = Desktop.Floors;
        x1 = Desktop.Left; x2 = Desktop.Right; y = Desktop.FloorAt(x);
        for (var i = 0; i < fl.Count; i++)
        {
            if (x < fl[i].x1 || x > fl[i].x2) continue;
            x1 = fl[i].x1; x2 = fl[i].x2;
            foreach (var g in fl) // 같은 높이로 붙어 있는 옆 모니터 바닥까지 이어서
            {
                if (Mathf.Abs(g.y - fl[i].y) > 0.05f) continue;
                if (Mathf.Abs(g.x1 - x2) < 0.05f) x2 = g.x2;
                if (Mathf.Abs(g.x2 - x1) < 0.05f) x1 = g.x1;
            }
            return;
        }
    }

    void Decide()
    {
        nextDecision = Time.time + UnityEngine.Random.Range(3f, 8f);
        if (Quiet) { Now = State.Idle; return; }
        var r = UnityEngine.Random.value;
        if (Look.Id == "noi" && r < 0.12f) { TeleportTo(RandomSpot()); return; } // 노이: 가끔 순간이동
        if (r < 0.55f) { Now = State.Walk; walkDir = UnityEngine.Random.value < 0.5f ? -1 : 1; }
        else Now = State.Idle;
    }

    // 알림: 바닥으로 내려와(창 위면 순간이동) seconds 동안 뛰어다닌다
    public void Alarm(float seconds)
    {
        alarmUntil = Time.time + seconds;
        if (standingOn != IntPtr.Zero || Now == State.Fall)
        {
            var x = Desktop.ClampToMonitors(Feet.x, 2f);
            TeleportTo(new Vector2(x, Desktop.FloorAt(x) + 0.02f));
        }
    }

    public void Fall()
    {
        standingOn = IntPtr.Zero;
        Now = State.Fall;
    }

    // ── 순간이동(노이즈로 흩어졌다가 다른 곳에서 모인다) ──

    public Vector2 RandomSpot()
    {
        var margin = Look.Width * 0.4f;
        if (Desktop.Platforms.Count > 0 && UnityEngine.Random.value < 0.5f)
        {
            var p = Desktop.Platforms[UnityEngine.Random.Range(0, Desktop.Platforms.Count)];
            if (p.x2 - p.x1 > margin * 2) return new Vector2(UnityEngine.Random.Range(p.x1 + margin, p.x2 - margin), p.y + 0.02f);
        }
        var f = Desktop.Floors.Count > 0 ? Desktop.Floors[UnityEngine.Random.Range(0, Desktop.Floors.Count)] : Desktop.MainFloor(); // 아무 모니터의 바닥
        var x = UnityEngine.Random.Range(f.x1 + margin, f.x2 - margin);
        return new Vector2(x, f.y + 0.02f);
    }

    public void TeleportTo(Vector2 target)
    {
        Look.Glitch(true); // 흩어진다
        Now = State.Teleport;
        teleportTo = target;
        teleportUntil = Time.time + 0.55f;
    }

    void UpdateTeleport()
    {
        if (Time.time < teleportUntil) return;
        transform.position = teleportTo;
        Look.Glitch(false); // 다시 모인다
        standingOn = IntPtr.Zero;
        vel = Vector2.zero;
        Now = State.Fall; // 그 자리 아래 발판에 내려앉는다
    }

    // ── 마우스 ──

    public void BeginDrag(Vector2 cursor)
    {
        Now = State.Drag;
        standingOn = IntPtr.Zero;
        dragOffset = Feet - cursor;
        lastDragPos = cursor;
        dragVel = Vector2.zero;
        shakeScore = 0;
    }

    public void DragTo(Vector2 cursor, float dt)
    {
        var p = cursor + dragOffset;
        transform.position = p;
        var v = (cursor - lastDragPos) / Mathf.Max(dt, 0.001f);
        dragVel = Vector2.Lerp(dragVel, v, 0.5f);
        // 좌우로 빠르게 흔들면(방향이 자주 바뀌면) 어지러워한다
        var sign = Math.Sign(v.x);
        if (sign != 0 && sign != lastShakeSign && Mathf.Abs(v.x) > 6f) { shakeScore += 1f; lastShakeSign = sign; }
        if (shakeScore > 5f) { OnReaction?.Invoke("dizzy"); shakeScore = 0; }
        lastDragPos = cursor;
    }

    public void EndDrag()
    {
        vel = Vector2.ClampMagnitude(dragVel, 40f); // 던지기: 놓기 직전 속도로 날아간다
        if (vel.magnitude > 10f) OnReaction?.Invoke("thrown");
        Now = State.Fall;
    }
}
