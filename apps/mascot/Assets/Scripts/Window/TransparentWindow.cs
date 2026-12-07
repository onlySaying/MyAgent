using System;
using System.Runtime.InteropServices;
using UnityEngine;

// 바탕화면 위에 캐릭터만 보이게 하는 창 처리입니다(Windows 전용, 빌드한 실행 파일에서만).
//   - 테두리 없는 창을 **모든 모니터를 덮는 크기**(가상 화면)로 띄우고, 카메라 배경(알파 0)을 DWM이 투명하게 그리게 한다
//   - 모니터를 꽂거나 빼면(싱글 ↔ 듀얼) 2초 안에 창 크기를 다시 맞춘다
//   - 항상 위, 작업 표시줄에 안 보임, 캐릭터·메뉴 밖은 클릭 통과
//   - 마우스 위치·버튼은 Win32로 읽는다(클릭 통과 중에는 창이 마우스 이벤트를 못 받아서)
// 에디터에서는 아무것도 하지 않는다(일반 창).
//
// 좌표: Win32 화면 좌표(픽셀, 주 모니터 왼쪽 위가 0,0, 보조 모니터는 음수일 수 있음)를 기준으로 쓴다.
// 배율(DPI): 이 스레드를 Per-Monitor DPI 인식으로 바꿔서 Win32가 실제 픽셀을 돌려주게 한다. 그래도 배율 좌표가 오면
// (예전 Windows 등) Scale(= 실제 높이 / Win32 높이)을 곱해 맞춘다.
public static class TransparentWindow
{
    [StructLayout(LayoutKind.Sequential)] struct Margins { public int left, right, top, bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int x, y; }

    [DllImport("user32.dll")] static extern IntPtr GetActiveWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr hWnd, int nIndex, uint dwNewLong);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("dwmapi.dll")] static extern int DwmExtendFrameIntoClientArea(IntPtr hWnd, ref Margins m);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point p);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vKey);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);

    const int GWL_STYLE = -16, GWL_EXSTYLE = -20;
    const uint WS_POPUP = 0x80000000, WS_VISIBLE = 0x10000000;
    const uint WS_EX_LAYERED = 0x00080000, WS_EX_TRANSPARENT = 0x00000020, WS_EX_TOOLWINDOW = 0x00000080;
    static readonly IntPtr HWND_TOPMOST = new(-1);
    const uint SWP_SHOWWINDOW = 0x0040, SWP_NOMOVE = 0x0002, SWP_NOSIZE = 0x0001, SWP_NOACTIVATE = 0x0010;
    const int SM_CYSCREEN = 1, SM_XVIRTUALSCREEN = 76, SM_YVIRTUALSCREEN = 77, SM_CXVIRTUALSCREEN = 78, SM_CYVIRTUALSCREEN = 79;

    static IntPtr hwnd;
    static bool clickThrough;
    static float lastDisplayCheck;
    public static IntPtr Hwnd => hwnd;
    public static bool Active { get; private set; }
    public static float Scale { get; private set; } = 1f;
    // 창(=가상 화면)의 Win32 좌표상 위치와 크기(실제 픽셀)
    public static int OriginX { get; private set; }
    public static int OriginY { get; private set; }
    public static int Width { get; private set; } = Screen.width;
    public static int Height { get; private set; } = Screen.height;
    public static event Action OnDisplaysChanged;
    // 바뀌기 전 창의 위치·크기. 캐릭터의 월드 좌표(창 가운데 기준)를 실제 화면 위치로 되돌려 옮기는 데 쓴다
    public static int PrevOriginX { get; private set; }
    public static int PrevOriginY { get; private set; }
    public static int PrevWidth { get; private set; }
    public static int PrevHeight { get; private set; }

    public static void Init()
    {
#if !UNITY_EDITOR && UNITY_STANDALONE_WIN
        try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch { } // PER_MONITOR_AWARE_V2: Win32가 실제 픽셀을 돌려준다
        hwnd = GetActiveWindow();
        SetWindowLong(hwnd, GWL_STYLE, WS_POPUP | WS_VISIBLE);
        var m = new Margins { left = -1 }; // 창 전체를 "유리"로: 알파 0인 곳은 뒤가 비친다
        DwmExtendFrameIntoClientArea(hwnd, ref m);
        Fit(force: true);
        clickThrough = false;
        Active = true;
        SetClickThrough(true);
        Debug.Log($"[Mascot] 화면: 가상 {OriginX},{OriginY} {Width}x{Height}, Scale {Scale}, 주 모니터 {Display.main.systemWidth}x{Display.main.systemHeight}");
#endif
    }

    // 모니터 구성이 바뀌었는지 보고, 바뀌었으면 창을 가상 화면 전체에 다시 맞춘다
    public static void CheckDisplays()
    {
#if !UNITY_EDITOR && UNITY_STANDALONE_WIN
        if (Time.unscaledTime - lastDisplayCheck < 2f) return;
        lastDisplayCheck = Time.unscaledTime;
        if (Fit(force: false)) OnDisplaysChanged?.Invoke();
#endif
    }

    static bool Fit(bool force)
    {
        var logical = GetSystemMetrics(SM_CYSCREEN);
        Scale = logical > 0 ? Display.main.systemHeight / (float)logical : 1f;
        if (Mathf.Abs(Scale - 1f) < 0.01f) Scale = 1f;
        var x = Mathf.RoundToInt(GetSystemMetrics(SM_XVIRTUALSCREEN) * Scale);
        var y = Mathf.RoundToInt(GetSystemMetrics(SM_YVIRTUALSCREEN) * Scale);
        var w = Mathf.RoundToInt(GetSystemMetrics(SM_CXVIRTUALSCREEN) * Scale);
        var h = Mathf.RoundToInt(GetSystemMetrics(SM_CYVIRTUALSCREEN) * Scale);
        if (!force && x == OriginX && y == OriginY && w == Width && h == Height) return false;
        PrevOriginX = OriginX; PrevOriginY = OriginY; PrevWidth = Width; PrevHeight = Height;
        OriginX = x; OriginY = y; Width = w; Height = h;
        SetWindowPos(hwnd, HWND_TOPMOST, x, y, w, h, SWP_SHOWWINDOW);
        return true;
    }

    // 키보드 입력을 받으려고 이 창을 앞으로(말 걸기 입력창을 열 때). 평소에는 다른 창의 입력을 뺏지 않는다
    public static void Focus()
    {
#if !UNITY_EDITOR && UNITY_STANDALONE_WIN
        SetClickThrough(false);
        SetForegroundWindow(hwnd);
#endif
    }

    public static void SetClickThrough(bool through)
    {
        if (!Active) return;
        if (through == clickThrough) return;
        clickThrough = through;
        // 작업 표시줄에 안 보이게(TOOLWINDOW) + 투명(LAYERED) + 필요하면 클릭 통과(TRANSPARENT)
        SetWindowLong(hwnd, GWL_EXSTYLE, WS_EX_LAYERED | WS_EX_TOOLWINDOW | 0x10u /* WS_EX_ACCEPTFILES */ | (through ? WS_EX_TRANSPARENT : 0));
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE); // 항상 위 유지
    }

    // 커서 위치(Unity 화면 좌표: 창 왼쪽 아래가 0,0, 실제 픽셀)
    public static Vector2 CursorScreen()
    {
#if !UNITY_EDITOR && UNITY_STANDALONE_WIN
        GetCursorPos(out var p);
        return new Vector2(p.x * Scale - OriginX, Screen.height - (p.y * Scale - OriginY));
#else
        return Input.mousePosition;
#endif
    }

    public static bool LeftDown()
    {
#if !UNITY_EDITOR && UNITY_STANDALONE_WIN
        return (GetAsyncKeyState(0x01) & 0x8000) != 0;
#else
        return Input.GetMouseButton(0);
#endif
    }

    public static bool RightDown()
    {
#if !UNITY_EDITOR && UNITY_STANDALONE_WIN
        return (GetAsyncKeyState(0x02) & 0x8000) != 0;
#else
        return Input.GetMouseButton(1);
#endif
    }
}
