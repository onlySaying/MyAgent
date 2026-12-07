using System;
using UnityEngine;

// 캐릭터 한 명의 "몸"입니다. 어디에 서 있고, 어떻게 움직이는지(물리와 행동)를 맡고, 그리기는 Character가 맡습니다.
//   - 중력: 발판(창 윗변)이나 바닥(작업 표시줄 위)에 내려앉는다. 서 있던 창을 옮기면 따라가고, 창이 사라지면 떨어진다
//   - 행동: 가만히 서기 / 앉기 / 걷기 / 벽 타기(화면 끝) / 창 끝에 매달리기 / (노이) 순간이동. 몇 초마다 다음 행동을 고른다
//   - 마우스: 잡아서 끌기(옷덜미 잡힌 자세), 놓으면 던져진다(놓기 직전 속도, 버둥), 세게 흔들면 어지러워한다, 머리를 문지르면 좋아한다
//   - 매 프레임 상태에 맞는 동작(Character.SetPose)을 고른다
public sealed class Body : MonoBehaviour
{
    public enum State { Idle, Walk, Fall, Drag, Teleport, Climb, Hang }

    public Character Look { get; private set; }
    public State Now { get; private set; } = State.Fall;
    public Vector2 Feet => transform.position;
    public string WorkPose { get; set; }
    public bool Quiet; // 집중 모드: 돌아다니지 않는다

    const float Gravity = -32f;  // 유닛/초² (3200px/초²)
    const float WalkSpeed = 1.1f;
    const float ClimbSpeed = 0.7f;
    bool jumping;
    float? alarmTargetX;
    float alarmUntil; // 알림 중: 바닥을 빠르게 뛰어다닌다
    Vector2 vel;
    IntPtr standingOn; // 서 있는 창(없으면 바닥)
    float standingX;   // 그 창의 왼쪽 끝 기준 위치(창이 움직이면 같이 움직이려고)
    float nextDecision;
    int walkDir = 1;
    const float TurnSeconds = 0.32f;
    int turnDirection, lookCandidate;
    float turnStarted, lookCandidateAt, lookCooldownUntil, lastLookSample;
    bool sitting;      // 가만히 있을 때 앉아 있는지
    string touchPose;
    float touchUntil;
    bool TouchActive => Time.time < touchUntil || (touchPose == "pet" && touchUntil > 0f && Time.time < touchUntil + 0.24f);
    float stumbleUntil;
    float wallReleaseUntil;
    float landUntil;   // 착지 직후 웅크렸다 일어나는 동안
    float plopUntil;   // 세게 떨어졌거나 어지러울 때 잠깐 털썩 주저앉아 있다
    // 창 끝에 매달리기
    IntPtr hangOn;
    float hangX, hangUntil;
    bool flailing;     // 던져져서 날아가는 중
    bool fromHand;     // 지금 떨어지는 게 주인님이 놓거나 던져서인지(아니면 스스로 뛰어내리거나 미끄러진 것)
    // 벽 타기
    float wallX, wallTop, climbTo, clingUntil, climbElapsed;
    int wallSide;      // 1 = 오른쪽 벽, -1 = 왼쪽 벽
    // 끌기·흔들기
    Vector2 dragOffset, lastDragPos, dragVel;
    float shakeScore;
    int lastShakeSign;
    // 순간이동
    enum TeleportPhase { Depart, Hidden, Arrive }
    TeleportPhase teleportPhase;
    float teleportUntil;
    Vector2 teleportTo;
    public event Action<string> OnReaction; // "dizzy", "thrown", "landed"(주인님이 떨어뜨림), "fell"(스스로 떨어짐), "climb", "hang", "teleport"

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
    public bool OverHead(Vector2 world) => HitTest(world) && world.y > Feet.y + Look.Height * 0.55f;

    void Update()
    {
        var dt = Mathf.Min(Time.deltaTime, 0.05f);
        if (Now is not (State.Idle or State.Walk))
        {
            touchUntil = 0f;
            turnDirection = lookCandidate = 0;
        }
        switch (Now)
        {
            case State.Drag: break; // MascotApp이 위치를 정한다
            case State.Teleport: UpdateTeleport(); break;
            case State.Fall: UpdateFall(dt); break;
            case State.Climb: UpdateClimb(dt); break;
            case State.Hang: UpdateHang(); break;
            default: UpdateGrounded(dt); break;
        }
        shakeScore = Mathf.Max(0, shakeScore - dt * 2f);
        Look.SetPose(PickPose());
    }

    // 지금 상태에 맞는 그림 동작
    string PickPose()
    {
        if (turnDirection != 0 && (Now is State.Idle or State.Walk))
        {
            var elapsed = Time.time - turnStarted;
            return elapsed >= 0.07f && elapsed < 0.23f ? "turn" : "stand";
        }
        if ((Now is State.Idle or State.Walk) && Time.time >= alarmUntil && !TouchActive
            && Time.time >= Mathf.Max(landUntil, stumbleUntil) && WorkPose != null) return WorkPose;
        switch (Now)
        {
            case State.Drag:
                if (Mathf.Abs(dragVel.x) > 3f) Look.Face(dragVel.x > 0 ? 1 : -1);
                return dragVel.magnitude > 12f ? "flail" : "lifted"; // 옷덜미가 잡혀 들려 있다. 세게 휘두르면 버둥
            case State.Fall:
                if (Mathf.Abs(vel.x) > 1f) Look.Face(vel.x > 0 ? 1 : -1);
                if (jumping && vel.y > -1.5f) return "jump";
                return flailing || vel.y < -3f ? "flail" : "stand"; // 떨어지는 중엔 버둥
            case State.Hang:
                return "hang";
            case State.Climb:
                if (wallReleaseUntil > 0f) return "wall_release";
                return Time.time < clingUntil || Feet.y >= climbTo - 0.01f ? "cling" : "climb";
            case State.Walk:
                return Time.time < alarmUntil ? "run" : Quiet ? (Look.Expression == "sleepy" ? "doze" : "stand") : "walk";
            case State.Teleport:
                return Look.Pose;
            default:
                if (Time.time < landUntil) return "land";
                if (Time.time < stumbleUntil) return "stumble";
                if (TouchActive) return Time.time < touchUntil ? touchPose : "pet_release";
                if (Time.time < plopUntil) return "sit";
                if (Look.Expression == "sleepy") return "doze";
                return sitting ? "sit" : "stand";
        }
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
        flailing = false;
        jumping = false;
        sitting = false;
        Now = State.Idle;
        nextDecision = Time.time + UnityEngine.Random.Range(1.5f, 4f);
        landUntil = impact > 3f ? Time.time + 0.34f : 0f;
        stumbleUntil = impact > 12f ? landUntil + 0.22f : 0f;
        // 세게 떨어졌다(말만 한다. 착지 뒤에 앉으면 어색해서 앉기는 뺐다).
        // 주인님이 놓거나 던진 거면 landed, 창에서 손을 놓거나 뛰어내린 거면 fell. 예전엔 둘 다 landed라서 혼자 떨어져 놓고 "주인님 왜 떨어뜨려요"라고 했다
        if (impact > 12f) OnReaction?.Invoke(fromHand ? "landed" : "fell");
        fromHand = false;
    }

    void UpdateGrounded(float dt)
    {
        var p = Feet;
        // 서 있는 창을 따라간다. 창이 없어졌거나 최소화되면 떨어진다
        float x1, x2, y, top1 = Desktop.Top, top2 = Desktop.Top;
        if (standingOn == IntPtr.Zero)
        {
            // 바닥: 지금 x가 있는 모니터의 작업 표시줄 위. 옆 모니터 바닥이 같은 높이로 이어지면 넘어갈 수 있다
            p.x = Desktop.ClampToMonitors(p.x, Look.Width * 0.3f); // 모니터를 뺐으면 남은 화면으로 데려온다
            FloorSpan(p.x, out x1, out x2, out y, out top1, out top2);
        }
        else
        {
            if (!Desktop.TryGet(standingOn, out var plat)) { Fall(); return; }
            x1 = plat.x1; x2 = plat.x2; y = plat.y;
            p.x = plat.x1 + standingX;
        }
        p.y = y;

        var alarm = Time.time < alarmUntil;
        if (!alarm && (TouchActive || Time.time < stumbleUntil || WorkPose != null))
        {
            turnDirection = 0;
            transform.position = p; // 서 있던 창은 계속 따라간다
            return;
        }
        if (alarm)
        {
            Now = State.Walk;
            if (alarmTargetX.HasValue)
            {
                var margin = Mathf.Min(Look.Width * 0.3f, (x2 - x1) * 0.5f);
                var target = Mathf.Clamp(alarmTargetX.Value, x1 + margin, x2 - margin);
                var distance = target - p.x;
                if (Mathf.Abs(distance) <= WalkSpeed * 3.5f * dt + 0.02f)
                {
                    p.x = target;
                    if (standingOn != IntPtr.Zero) standingX = p.x - x1;
                    transform.position = p;
                    Now = State.Idle;
                    alarmUntil = 0f;
                    alarmTargetX = null;
                    nextDecision = Time.time + 2f;
                    return;
                }
                walkDir = distance > 0f ? 1 : -1;
            }
        }
        if (approachUntil > Time.time && !Quiet && !alarm) // 커서 쪽으로 다가가는 중(노이)
        {
            if (Mathf.Abs(p.x - approachX) < Look.Width * 0.6f) { approachUntil = 0; Now = State.Idle; nextDecision = Time.time + 4f; }
            else { Now = State.Walk; walkDir = approachX > p.x ? 1 : -1; }
        }
        if (Now == State.Walk && (!Quiet || alarm) && turnDirection == 0 && Look.Facing != walkDir)
            BeginGroundTurn(walkDir);
        if (UpdateGroundTurn())
        {
            transform.position = p;
            return;
        }
        if (Now == State.Walk && (!Quiet || alarm))
        {
            p.x += walkDir * (alarm ? WalkSpeed * 3.5f : WalkSpeed) * dt;
            Look.Face(walkDir);
            var margin = Look.Width * 0.3f;
            if (p.x < x1 + margin || p.x > x2 - margin)
            {
                // 바닥의 끝 = 화면 끝(벽). 가끔 벽을 탄다
                var side = p.x > x2 - margin ? 1 : -1;
                var wall = side > 0 ? x2 : x1;
                var beyond = wall + side * 0.2f; // 끝 너머에 모니터가 없어야 진짜 벽(높이가 다른 옆 모니터와의 경계는 벽이 아니다)
                if (!alarm && standingOn == IntPtr.Zero && Mathf.Abs(Desktop.ClampToMonitors(beyond, 0f) - beyond) > 0.01f && UnityEngine.Random.value < 0.4f)
                {
                    StartClimb(side, wall, y, side > 0 ? top2 : top1);
                    return;
                }
                if (!alarm && standingOn != IntPtr.Zero && UnityEngine.Random.value < 0.4f)
                {
                    transform.position = p;
                    if (UnityEngine.Random.value < 0.5f && StartHang(side)) return; // 창 끝에 매달리거나
                    Jump(walkDir * WalkSpeed, 2.8f); return; // 창 끝에서 작게 도약한다
                }
                walkDir = -walkDir;
                p.x = Mathf.Clamp(p.x, x1 + margin, x2 - margin);
            }
        }
        if (standingOn != IntPtr.Zero && Desktop.TryGet(standingOn, out var pl)) standingX = p.x - pl.x1;
        transform.position = p;

        if (!alarm && Time.time >= nextDecision) Decide();
    }

    // x가 있는 바닥이 어디서 어디까지 이어지는지, 양 끝 벽의 높이(그 모니터의 위쪽)
    static void FloorSpan(float x, out float x1, out float x2, out float y, out float top1, out float top2)
    {
        var fl = Desktop.Floors;
        x1 = Desktop.Left; x2 = Desktop.Right; y = Desktop.FloorAt(x); top1 = top2 = Desktop.Top;
        for (var i = 0; i < fl.Count; i++)
        {
            if (x < fl[i].x1 || x > fl[i].x2) continue;
            x1 = fl[i].x1; x2 = fl[i].x2; top1 = top2 = fl[i].top;
            foreach (var g in fl) // 같은 높이로 붙어 있는 옆 모니터 바닥까지 이어서
            {
                if (Mathf.Abs(g.y - fl[i].y) > 0.05f) continue;
                if (Mathf.Abs(g.x1 - x2) < 0.05f) { x2 = g.x2; top2 = g.top; }
                if (Mathf.Abs(g.x2 - x1) < 0.05f) { x1 = g.x1; top1 = g.top; }
            }
            return;
        }
    }

    void Decide()
    {
        nextDecision = Time.time + UnityEngine.Random.Range(3f, 8f);
        sitting = false;
        if (Quiet) { Now = State.Idle; sitting = UnityEngine.Random.value < 0.6f; return; } // 집중 모드: 대개 앉아서 기다린다
        var r = UnityEngine.Random.value;
        if (Look.Id == "noi" && r < 0.12f) { TeleportTo(RandomSpot()); OnReaction?.Invoke("teleport"); return; } // 노이: 가끔 순간이동
        if (r < 0.20f) { Jump(0f, 5.2f); return; }
        if (r < 0.55f) { Now = State.Walk; walkDir = UnityEngine.Random.value < 0.5f ? -1 : 1; }
        else { Now = State.Idle; sitting = UnityEngine.Random.value < (Look.Id == "sian" ? 0.5f : 0.3f); } // 시안이 더 자주 앉는다
    }

    // ── 벽 타기(화면 끝) ──

    void StartClimb(int side, float wall, float floorY, float top)
    {
        var maxY = top - Look.ClimbClearance - 0.2f;
        if (maxY < floorY + 1.5f) { walkDir = -walkDir; return; } // 오를 높이가 없다
        Now = State.Climb;
        OnReaction?.Invoke("climb");
        wallSide = side;
        wallX = wall;
        wallTop = top;
        climbTo = UnityEngine.Random.Range(floorY + 1.5f, maxY);
        wallReleaseUntil = 0f;
        Look.ClimbElapsed = climbElapsed = 0f;
        clingUntil = Time.time + 0.4f; // 벽에 먼저 붙고
        Look.Face(side);
        transform.position = new Vector2(wall - side * Look.WallOffset, floorY + 0.05f);
    }

    void UpdateClimb(float dt)
    {
        var p = Feet;
        // 모니터를 빼서 벽이 없어졌으면 떨어진다
        if (Desktop.ClampToMonitors(wallX - wallSide * 0.1f, 0f) is var inside && Mathf.Abs(inside - (wallX - wallSide * 0.1f)) > 0.01f) { LetGo(); return; }
        p.x = wallX - wallSide * Look.WallOffset;
        if (Time.time >= clingUntil && p.y < climbTo)
        {
            var before = ClimbTravel(climbElapsed);
            if (Look.HasRearClimb)
                dt = Mathf.Min(dt, (climbTo - p.y) / Look.RearClimbSpeed);
            Look.ClimbElapsed = climbElapsed += dt;
            p.y = Mathf.Min(climbTo, p.y + ClimbTravel(climbElapsed) - before);
            if (p.y >= climbTo) clingUntil = Time.time + UnityEngine.Random.Range(1.5f, 3.5f); // 다 오르면 잠깐 매달려 있다가
        }
        else if (p.y >= climbTo && Time.time >= clingUntil)
        {
            if (wallReleaseUntil <= 0f) wallReleaseUntil = Time.time + 0.24f;
            else if (Time.time >= wallReleaseUntil) { transform.position = p; LetGo(); return; }
        }
        transform.position = p;
    }

    float ClimbTravel(float elapsed)
    {
        if (Look.HasRearClimb) return elapsed * Look.RearClimbSpeed;
        const float strokeSeconds = 1f / 3f;
        var stroke = elapsed / strokeSeconds;
        var whole = Mathf.Floor(stroke);
        var pull = Mathf.InverseLerp(0.18f, 0.91f, stroke - whole);
        return (whole + Mathf.SmoothStep(0f, 1f, pull)) * ClimbSpeed * strokeSeconds;
    }

    // ── 창 끝에 매달리기 ──

    bool StartHang(int side)
    {
        if (!Desktop.TryGet(standingOn, out var plat)) return false;
        if (plat.y - Look.HangReach < Desktop.FloorAt(Feet.x) + 0.3f) return false; // 바닥에 발이 닿을 만큼 낮은 창
        var edge = side > 0 ? plat.x2 : plat.x1;
        // 잡을 모서리가 화면 안쪽으로 몸 너비만큼 여유가 있을 때만(창이 화면 밖으로 나가 있거나 화면 끝에 붙어 있으면 몸이 화면 밖으로 넘어갔다)
        if (!InsideMonitors(edge - side * Look.Width * 0.12f)) return false;
        hangOn = standingOn;
        hangX = edge - side * Look.Width * 0.12f - plat.x1; // 손이 창 끝 안쪽을 잡게
        hangUntil = Time.time + UnityEngine.Random.Range(2f, 5f);
        standingOn = IntPtr.Zero;
        Now = State.Hang;
        OnReaction?.Invoke("hang");
        return true;
    }

    void UpdateHang()
    {
        if (!Desktop.TryGet(hangOn, out var plat)) { Fall(); return; } // 창이 닫히거나 최소화되면 떨어진다
        var x = plat.x1 + hangX;
        if (!InsideMonitors(x)) { vel = Vector2.zero; Fall(); return; } // 창이 화면 밖으로 끌려가면 손을 놓는다
        transform.position = new Vector2(x, plat.y - Look.HangReach); // 창을 옮기면 매달린 채로 따라간다
        if (Time.time < hangUntil) return;
        if (UnityEngine.Random.value < 0.4f) // 다시 올라가거나
        {
            standingOn = hangOn;
            standingX = hangX - Mathf.Sign(hangX - (plat.x2 - plat.x1) / 2f) * Look.Width * 0.2f;
            transform.position = new Vector2(plat.x1 + standingX, plat.y);
            Now = State.Idle;
            nextDecision = Time.time + UnityEngine.Random.Range(1.5f, 4f);
        }
        else { vel = Vector2.zero; Fall(); } // 손을 놓는다
    }

    // 몸 전체가 어느 모니터 안에 들어가는 x인지(몸 너비의 절반 + 여유)
    bool InsideMonitors(float x) => Mathf.Abs(Desktop.ClampToMonitors(x, Look.Width * 0.6f) - x) < 0.01f;

    void LetGo()
    {
        wallReleaseUntil = 0f;
        vel = new Vector2(-wallSide * 1.6f, 1.5f); // 벽을 차고 살짝 뛰어내린다
        Look.Face(-wallSide);
        Fall();
    }

    // 알림: 바닥으로 내려와(창 위면 순간이동) seconds 동안 뛰어다닌다
    float approachX, approachUntil;

    // 가만히 서 있거나 앉아 있으면 그쪽을 쳐다본다(커서가 가까이 왔을 때)
    public void LookAt(float x)
    {
        if (Now != State.Idle || TouchActive || turnDirection != 0 || Time.time < lookCooldownUntil) return;
        var distance = x - Feet.x;
        var direction = Mathf.Abs(distance) < Look.Width * 0.20f ? 0 : distance > 0f ? 1 : -1;
        if (direction != lookCandidate || Time.time - lastLookSample > 0.10f)
        {
            lookCandidate = direction;
            lookCandidateAt = Time.time;
        }
        lastLookSample = Time.time;
        if (direction != 0 && direction != Look.Facing && Time.time - lookCandidateAt >= 0.19f)
            BeginGroundTurn(direction);
    }

    void BeginGroundTurn(int direction)
    {
        turnDirection = direction;
        turnStarted = Time.time;
    }

    bool UpdateGroundTurn()
    {
        if (turnDirection == 0) return false;
        var elapsed = Time.time - turnStarted;
        if (elapsed >= 0.23f) Look.Face(turnDirection);
        if (elapsed < TurnSeconds) return true;
        turnDirection = lookCandidate = 0;
        lookCooldownUntil = Time.time + 0.28f;
        return false;
    }

    // 바닥에 있으면 x 쪽으로 몇 초 동안 걸어간다(노이가 커서를 따라온다)
    public void Approach(float x, float seconds)
    {
        if (Now != State.Idle && Now != State.Walk) return;
        approachX = x;
        approachUntil = Time.time + seconds;
        sitting = false;
    }

    public void Alarm(float seconds, float? targetX = null)
    {
        alarmUntil = Time.time + seconds;
        alarmTargetX = targetX;
        sitting = false;
        if (standingOn != IntPtr.Zero || Now is State.Fall or State.Climb or State.Hang)
        {
            var x = Desktop.ClampToMonitors(Feet.x, 2f);
            TeleportTo(new Vector2(x, Desktop.FloorAt(x) + 0.02f));
        }
    }

    void Jump(float horizontal, float upward)
    {
        vel = new Vector2(horizontal, upward);
        Fall();
        jumping = true;
    }

    public void Fall()
    {
        jumping = false;
        standingOn = IntPtr.Zero;
        Now = State.Fall;
    }

    // 어지러움 등으로 잠깐 털썩 주저앉는다
    public void Plop(float seconds) => plopUntil = Time.time + seconds;

    public bool CanGlance => Now == State.Idle && !Quiet && !TouchActive
        && Time.time >= Mathf.Max(landUntil, stumbleUntil) && !Look.IsTalking && Look.Expression != "sleepy";

    public void PlayTouchReaction(string pose, float seconds, bool restart = true)
    {
        if (Now is not (State.Idle or State.Walk) || Time.time < Mathf.Max(landUntil, stumbleUntil) || Time.time < alarmUntil) return;
        Now = State.Idle;
        turnDirection = lookCandidate = 0;
        var samePose = touchPose == pose && Time.time < touchUntil;
        touchPose = pose;
        touchUntil = Time.time + seconds;
        nextDecision = Mathf.Max(nextDecision, touchUntil + 0.25f);
        if (restart || !samePose) Look.SetPose(pose, restart: true);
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
        jumping = false;
        teleportTo = target;
        if (Now == State.Teleport && teleportPhase != TeleportPhase.Arrive) return;
        Now = State.Teleport;
        teleportPhase = TeleportPhase.Depart;
        teleportUntil = Time.time + 0.23f;
        Look.SetPose("teleport_out", restart: true);
    }

    void UpdateTeleport()
    {
        if (Time.time < teleportUntil) return;
        switch (teleportPhase)
        {
            case TeleportPhase.Depart:
                Look.Glitch(true);
                teleportPhase = TeleportPhase.Hidden;
                teleportUntil = Time.time + 0.12f;
                return;
            case TeleportPhase.Hidden:
                transform.position = teleportTo;
                Look.SetPose("teleport_in", restart: true);
                Look.Glitch(false);
                teleportPhase = TeleportPhase.Arrive;
                teleportUntil = Time.time + 0.30f;
                return;
            case TeleportPhase.Arrive:
                standingOn = IntPtr.Zero;
                vel = Vector2.zero;
                flailing = false;
                Now = State.Fall;
                return;
        }
    }

    // ── 마우스 ──

    public void BeginDrag(Vector2 cursor)
    {
        Now = State.Drag;
        jumping = false;
        standingOn = IntPtr.Zero;
        sitting = false;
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
        flailing = vel.magnitude > 10f;
        fromHand = true;
        if (flailing) OnReaction?.Invoke("thrown");
        Now = State.Fall;
    }
}
