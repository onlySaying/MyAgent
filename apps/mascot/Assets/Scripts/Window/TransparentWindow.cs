using System;
using System.Runtime.InteropServices;
using UnityEngine;

// 바탕화면 위에 캐릭터만 보이게 하는 창 처리입니다(Windows 전용, 빌드한 실행 파일에서만).
//   - 테두리 없는 창을 화면 전체 크기로 띄우고, 카메라 배경(알파 0)을 DWM이 투명하게 그리게 한다
//   - 항상 위, 작업 표시줄에 안 보임
//   - 커서가 캐릭터·메뉴 위가 아니면 클릭이 뒤의 창으로 통과(WS_EX_TRANSPARENT)
//   - 마우스 위치·버튼은 Unity 입력 대신 Win32로 읽는다. 클릭 통과 중에는 창이 마우스 이벤트를 아예 못 받기 때문
// 에디터에서는 아무것도 하지 않는다(일반 창으로 보인다).
//
// 배율(DPI): 이 프로세스에서 Win32가 돌려주는 좌표(커서, 작업 영역, 다른 창 위치)는 Windows 배율(예: 150%)이 적용된
// 좌표로 온다. 화면은 실제 픽셀이라 Scale(= 실제 높이 / Win32 높이)을 곱해 맞춘다. 처음엔 이걸 몰라 캐릭터가 220px 떠 있었다.
public static class TransparentWindow
{
    [StructLayout(LayoutKind.Sequential)] struct Margins { public int left, right, top, bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int x, y; }
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int left, top, right, bottom; }

    [DllImport("user32.dll")] static extern IntPtr GetActiveWindow();
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr hWnd, int nIndex, uint dwNewLong);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("dwmapi.dll")] static extern int DwmExtendFrameIntoClientArea(IntPtr hWnd, ref Margins m);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point p);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vKey);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action, uint param, ref Rect rect, uint winIni);

    const int GWL_STYLE = -16, GWL_EXSTYLE = -20;
    const uint WS_POPUP = 0x80000000, WS_VISIBLE = 0x10000000;
    const uint WS_EX_LAYERED = 0x00080000, WS_EX_TRANSPARENT = 0x00000020, WS_EX_TOOLWINDOW = 0x00000080;
    static readonly IntPtr HWND_TOPMOST = new(-1);
    const uint SWP_SHOWWINDOW = 0x0040, SWP_NOMOVE = 0x0002, SWP_NOSIZE = 0x0001, SWP_NOACTIVATE = 0x0010;

    static IntPtr hwnd;
    static bool clickThrough;
    public static IntPtr Hwnd => hwnd;
    public static bool Active { get; private set; }
    public static int Width { get; private set; } = Screen.width;
    public static int Height { get; private set; } = Screen.height;
    public static float Scale { get; private set; } = 1f;

    public static void Init()
    {
#if !UNITY_EDITOR && UNITY_STANDALONE_WIN
        hwnd = GetActiveWindow();
        Width = Display.main.systemWidth;  // 주 모니터의 실제 해상도(픽셀)
        Height = Display.main.systemHeight;
        var logical = GetSystemMetrics(1);
        Scale = logical > 0 ? Height / (float)logical : 1f;
        SetWindowLong(hwnd, GWL_STYLE, WS_POPUP | WS_VISIBLE);
        var m = new Margins { left = -1 }; // 창 전체를 "유리"로: 알파 0인 곳은 뒤가 비친다
        DwmExtendFrameIntoClientArea(hwnd, ref m);
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, Width, Height, SWP_SHOWWINDOW);
        clickThrough = false;
        SetClickThrough(true);
        Active = true;
#endif
    }

    // 화면 아래에서 작업 표시줄이 차지하는 높이(실제 픽셀)
    public static int TaskbarInset()
    {
#if !UNITY_EDITOR && UNITY_STANDALONE_WIN
        var r = new Rect();
        if (SystemParametersInfo(0x0030 /* SPI_GETWORKAREA */, 0, ref r, 0))
            return Mathf.Max(0, Mathf.RoundToInt((GetSystemMetrics(1) - r.bottom) * Scale));
#endif
        return 0;
    }

    public static void SetClickThrough(bool through)
    {
        if (!Active) return;
        if (through == clickThrough) return;
        clickThrough = through;
        // 작업 표시줄에 안 보이게(TOOLWINDOW) + 투명(LAYERED) + 필요하면 클릭 통과(TRANSPARENT)
        SetWindowLong(hwnd, GWL_EXSTYLE, WS_EX_LAYERED | WS_EX_TOOLWINDOW | (through ? WS_EX_TRANSPARENT : 0));
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE); // 항상 위 유지
    }

    // 커서 위치(Unity 화면 좌표: 왼쪽 아래가 0,0, 실제 픽셀)
    public static Vector2 CursorScreen()
    {
#if !UNITY_EDITOR && UNITY_STANDALONE_WIN
        GetCursorPos(out var p);
        return new Vector2(p.x * Scale, Height - p.y * Scale);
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
