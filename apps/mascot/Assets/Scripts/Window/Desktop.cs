using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using UnityEngine;

// 바탕화면을 "지형"으로 읽습니다(Windows 전용).
//   - 바닥: 모니터마다 작업 표시줄 윗면(작업 영역 아래쪽). 듀얼 모니터면 바닥이 두 개다
//   - 발판: 열려 있는 창들의 윗변(제목 표시줄). 캐릭터가 올라서고, 창을 옮기면 같이 움직인다
//   - 전체화면 앱이 앞에 있는지(게임·영상·화면 공유 중이면 숨는다)
// 좌표는 월드 단위로 바꿔 돌려준다: 100픽셀 = 1유닛, 창(=모든 모니터를 덮는 가상 화면) 가운데가 (0,0), 위가 +y.
public static class Desktop
{
    public struct Platform
    {
        public IntPtr hwnd;
        public float x1, x2, y; // 월드 좌표의 윗변
    }

    public struct Floor
    {
        public float x1, x2, y, top; // 모니터 하나의 작업 영역 아래쪽(월드), top = 그 모니터 작업 영역의 위쪽(벽을 어디까지 오를 수 있는지)
    }

    [StructLayout(LayoutKind.Sequential)] struct Rect { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)] struct MonitorInfo { public int cbSize; public Rect monitor, work; public uint flags; }
    delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);
    delegate bool MonitorProc(IntPtr monitor, IntPtr hdc, ref Rect r, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, MonitorProc cb, IntPtr data);
    [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect r);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder sb, int max);
    [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr hwnd);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out Rect value, int size);

    const int GWL_EXSTYLE = -20;
    const int WS_EX_TOOLWINDOW = 0x80, WS_EX_NOACTIVATE = 0x08000000;
    const int DWMWA_EXTENDED_FRAME_BOUNDS = 9, DWMWA_CLOAKED = 14;

    public static readonly List<Platform> Platforms = new();
    public static readonly List<Floor> Floors = new();
    public static float Left => -Screen.width / 200f;
    public static float Right => Screen.width / 200f;
    public static float Top => Screen.height / 200f;
    public static bool FullscreenAppInFront { get; private set; }

    static float lastRefresh = -10f;
    static readonly StringBuilder cls = new(64);

    // Win32 화면 좌표(실제 픽셀) → 월드
    public static Vector2 ScreenPxToWorld(float x, float y) =>
        new((x - TransparentWindow.OriginX - Screen.width / 2f) / 100f, (Screen.height / 2f - (y - TransparentWindow.OriginY)) / 100f);

    // x 위치의 바닥 높이. 그 x가 어느 모니터에도 없으면(모니터 사이 빈 곳) 가장 가까운 모니터의 바닥
    public static float FloorAt(float x)
    {
        if (Floors.Count == 0) return -Screen.height / 200f;
        Floor best = Floors[0];
        var bestDist = float.MaxValue;
        foreach (var f in Floors)
        {
            if (x >= f.x1 && x <= f.x2) return f.y;
            var d = Mathf.Min(Mathf.Abs(x - f.x1), Mathf.Abs(x - f.x2));
            if (d < bestDist) { bestDist = d; best = f; }
        }
        return best.y;
    }

    // x를 가장 가까운 모니터 안쪽으로(모니터를 뺐을 때 그쪽에 있던 캐릭터를 데려온다)
    public static float ClampToMonitors(float x, float margin)
    {
        foreach (var f in Floors) if (x >= f.x1 + margin && x <= f.x2 - margin) return x;
        var best = x;
        var bestDist = float.MaxValue;
        foreach (var f in Floors)
        {
            var c = Mathf.Clamp(x, f.x1 + margin, f.x2 - margin);
            var d = Mathf.Abs(c - x);
            if (d < bestDist) { bestDist = d; best = c; }
        }
        return best;
    }

    public static Floor MainFloor() => Floors.Count > 0 ? Floors[0] : new Floor { x1 = Left, x2 = Right, y = -Screen.height / 200f, top = Top };

    public static void Refresh(IntPtr self, bool force = false)
    {
        if (!force && Time.unscaledTime - lastRefresh < 0.25f) return; // 초당 4번이면 창을 옮길 때도 충분히 따라간다
        lastRefresh = Time.unscaledTime;
        Platforms.Clear();
        Floors.Clear();
#if !UNITY_EDITOR && UNITY_STANDALONE_WIN
        var scale = TransparentWindow.Scale;
        // 모니터마다 작업 영역(작업 표시줄을 뺀 부분)의 아래쪽이 바닥. 주 모니터(flags 1)를 맨 앞에
        EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (IntPtr mon, IntPtr hdc, ref Rect _, IntPtr data) =>
        {
            var info = new MonitorInfo { cbSize = Marshal.SizeOf<MonitorInfo>() };
            if (!GetMonitorInfo(mon, ref info)) return true;
            var a = ScreenPxToWorld(info.work.left * scale, info.work.bottom * scale);
            var b = ScreenPxToWorld(info.work.right * scale, info.work.bottom * scale);
            var t = ScreenPxToWorld(info.work.left * scale, info.work.top * scale);
            var f = new Floor { x1 = a.x, x2 = b.x, y = a.y, top = t.y };
            if ((info.flags & 1) != 0) Floors.Insert(0, f); else Floors.Add(f);
            return true;
        }, IntPtr.Zero);

        var covered = new List<Rect>(); // 앞에 있는 창이 가린 윗변은 발판이 아니다(뒤에 깔린 창)
        EnumWindows((h, _) =>
        {
            if (h == self || !IsWindowVisible(h) || IsIconic(h)) return true;
            var ex = GetWindowLong(h, GWL_EXSTYLE);
            if ((ex & WS_EX_TOOLWINDOW) != 0 || (ex & WS_EX_NOACTIVATE) != 0) return true;
            if (DwmGetWindowAttribute(h, DWMWA_CLOAKED, out int cloaked, 4) == 0 && cloaked != 0) return true; // 다른 가상 데스크톱 등
            if (GetWindowTextLength(h) == 0) return true;
            cls.Clear();
            GetClassName(h, cls, 64);
            var c = cls.ToString();
            if (c is "Progman" or "WorkerW" or "Shell_TrayWnd" or "Shell_SecondaryTrayWnd") return true;
            // DWM의 창 테두리 좌표는 배율 적용 없이 실제 픽셀로 온다. GetWindowRect는 배율이 적용된 좌표일 수 있어 Scale을 곱한다.
            // 처음엔 둘 다 Scale을 곱해서, 발판이 실제 창보다 1.5배 먼 곳에 생겼다(창을 옮기면 캐릭터가 공중에 떠 있던 원인)
            float s;
            if (DwmGetWindowAttribute(h, DWMWA_EXTENDED_FRAME_BOUNDS, out Rect r, Marshal.SizeOf<Rect>()) == 0) s = 1f;
            else if (GetWindowRect(h, out r)) s = scale;
            else return true;
            var px = new Rect { left = (int)(r.left * s), top = (int)(r.top * s), right = (int)(r.right * s), bottom = (int)(r.bottom * s) };
            if (px.right - px.left < 200 || px.bottom - px.top < 100) return true; // 아주 작은 창은 발판으로 안 쓴다
            var mid = (px.left + px.right) / 2;
            foreach (var f in covered) if (mid > f.left && mid < f.right && px.top > f.top && px.top < f.bottom) return true;
            covered.Add(px);
            var a = ScreenPxToWorld(px.left, px.top);
            var b = ScreenPxToWorld(px.right, px.top);
            if (a.y >= Top - 0.05f) return true; // 화면 맨 위에 붙은 윗변(최대화 창)은 쓸 데가 없다
            if (a.y < FloorAt((a.x + b.x) / 2) + 0.5f) return true; // 바닥에 거의 붙은 윗변은 의미 없다
            Platforms.Add(new Platform { hwnd = h, x1 = a.x, x2 = b.x, y = a.y });
            return true;
        }, IntPtr.Zero);
        FullscreenAppInFront = IsFullscreen(GetForegroundWindow(), self);
#else
        Floors.Add(new Floor { x1 = Left, x2 = Right, y = -Screen.height / 200f, top = Top });
#endif
    }

    static bool IsFullscreen(IntPtr h, IntPtr self)
    {
        // 앞에 있는 창이 자기 모니터를 통째로 덮으면 전체화면(게임·영상·화면 공유)
        if (h == IntPtr.Zero || h == self) return false;
        cls.Clear();
        GetClassName(h, cls, 64);
        if (cls.ToString() is "Progman" or "WorkerW") return false; // 바탕화면 자체
        if (!GetWindowRect(h, out var r)) return false;
        var info = new MonitorInfo { cbSize = Marshal.SizeOf<MonitorInfo>() };
        if (!GetMonitorInfo(MonitorFromWindow(h, 2 /* NEAREST */), ref info)) return false;
        return r.left <= info.monitor.left && r.top <= info.monitor.top && r.right >= info.monitor.right && r.bottom >= info.monitor.bottom;
    }

    // x에서 이 높이 아래로 처음 만나는 발판의 y(없으면 그 모니터의 바닥)
    public static float GroundBelow(float x, float fromY, out IntPtr hwnd)
    {
        var best = FloorAt(x);
        hwnd = IntPtr.Zero;
        foreach (var p in Platforms)
            if (x >= p.x1 && x <= p.x2 && p.y <= fromY + 0.01f && p.y > best) { best = p.y; hwnd = p.hwnd; }
        return best;
    }

    public static bool TryGet(IntPtr hwnd, out Platform p)
    {
        foreach (var q in Platforms) if (q.hwnd == hwnd) { p = q; return true; }
        p = default;
        return false;
    }
}

