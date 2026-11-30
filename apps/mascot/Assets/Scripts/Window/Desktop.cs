using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using UnityEngine;

// 바탕화면을 "지형"으로 읽습니다(Windows 전용).
//   - 바닥: 작업 표시줄 윗면(작업 영역 아래쪽)
//   - 발판: 열려 있는 창들의 윗변(제목 표시줄). 캐릭터가 올라서고, 창을 옮기면 같이 움직인다
//   - 전체화면 앱이 앞에 있는지(게임·영상·화면 공유 중이면 숨는다)
// 좌표는 월드 단위로 바꿔 돌려준다: 100픽셀 = 1유닛, 화면 가운데가 (0,0), 위가 +y.
public static class Desktop
{
    public struct Platform
    {
        public IntPtr hwnd;
        public float x1, x2, y; // 월드 좌표의 윗변
    }

    [StructLayout(LayoutKind.Sequential)] struct Rect { public int left, top, right, bottom; }
    delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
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
    public static float FloorY { get; private set; }
    public static float Left => -Screen.width / 200f;
    public static float Right => Screen.width / 200f;
    public static float Top => Screen.height / 200f;
    public static bool FullscreenAppInFront { get; private set; }

    static float lastRefresh = -10f;
    static readonly StringBuilder cls = new(64);

    public static Vector2 ScreenPxToWorld(float x, float y) => new((x - Screen.width / 2f) / 100f, (Screen.height / 2f - y) / 100f);

    public static void Refresh(IntPtr self, bool force = false)
    {
        if (!force && Time.unscaledTime - lastRefresh < 0.25f) return; // 초당 4번이면 창을 옮길 때도 충분히 따라간다
        lastRefresh = Time.unscaledTime;
        FloorY = -Screen.height / 200f + TransparentWindow.TaskbarInset() / 100f;
        Platforms.Clear();
#if !UNITY_EDITOR && UNITY_STANDALONE_WIN
        var covered = new List<Rect>(); // 앞에 있는 창이 가린 부분 위의 윗변은 발판이 아니다(뒤에 깔린 창)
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
            // DWM의 창 테두리 좌표는 배율 적용 없이 실제 픽셀로 온다. GetWindowRect는 배율이 적용된 좌표라 Scale을 곱해야 한다.
            // 처음엔 둘 다 Scale을 곱해서, 발판이 실제 창보다 1.5배 먼 곳에 생겼다(창을 옮기면 캐릭터가 공중에 떠 있던 원인)
            float s;
            if (DwmGetWindowAttribute(h, DWMWA_EXTENDED_FRAME_BOUNDS, out Rect r, Marshal.SizeOf<Rect>()) == 0) s = 1f;
            else if (GetWindowRect(h, out r)) s = TransparentWindow.Scale;
            else return true;
            var px = new Rect { left = (int)(r.left * s), top = (int)(r.top * s), right = (int)(r.right * s), bottom = (int)(r.bottom * s) };
            if (px.right - px.left < 200 || px.bottom - px.top < 100) return true; // 아주 작은 창은 발판으로 안 쓴다
            if (px.top <= 2 && px.right - px.left >= Screen.width - 2) { covered.Add(px); return true; } // 최대화 창: 윗변이 화면 맨 위라 쓸 데가 없다
            // 위쪽(먼저 나온 = 앞) 창이 이 창의 윗변을 가리고 있으면 그 부분은 빼야 하지만, 간단히 윗변 가운데가 가려졌으면 건너뛴다
            var mid = (px.left + px.right) / 2;
            foreach (var f in covered) if (mid > f.left && mid < f.right && px.top > f.top && px.top < f.bottom) return true;
            covered.Add(px);
            var a = ScreenPxToWorld(px.left, px.top);
            var b = ScreenPxToWorld(px.right, px.top);
            if (a.y < FloorY + 0.5f) return true; // 바닥에 거의 붙은 윗변은 의미 없다
            Platforms.Add(new Platform { hwnd = h, x1 = a.x, x2 = b.x, y = a.y });
            return true;
        }, IntPtr.Zero);
        FullscreenAppInFront = IsFullscreen(GetForegroundWindow(), self);
#endif
    }

    static bool IsFullscreen(IntPtr h, IntPtr self)
    {
        if (h == IntPtr.Zero || h == self) return false;
        cls.Clear();
        GetClassName(h, cls, 64);
        if (cls.ToString() is "Progman" or "WorkerW") return false; // 바탕화면 자체
        if (!GetWindowRect(h, out var r)) return false;
        var s = TransparentWindow.Scale;
        return r.left * s <= 0 && r.top * s <= 0 && r.right * s >= Screen.width - 1 && r.bottom * s >= Screen.height - 1;
    }

    // x에서 이 높이 아래로 처음 만나는 발판의 y(없으면 바닥)
    public static float GroundBelow(float x, float fromY, out IntPtr hwnd)
    {
        var best = FloorY;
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
