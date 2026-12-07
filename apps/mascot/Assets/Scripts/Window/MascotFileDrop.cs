using System;
using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using System.Text;

// Accept Explorer drops through the existing Unity window without blocking its message loop.
public sealed class MascotFileDrop : IDisposable
{
    public struct Drop { public string Path; public float X, Y; }
    public readonly ConcurrentQueue<Drop> Pending = new ConcurrentQueue<Drop>();
#if UNITY_STANDALONE_WIN && !UNITY_EDITOR
    [StructLayout(LayoutKind.Sequential)] struct Point { public int X,Y; }
    [StructLayout(LayoutKind.Sequential)] struct Bounds { public int Left,Top,Right,Bottom; }
    delegate IntPtr Proc(IntPtr window, uint message, IntPtr wParam, IntPtr lParam, UIntPtr id, UIntPtr data);
    [DllImport("comctl32.dll")] static extern bool SetWindowSubclass(IntPtr window, Proc proc, UIntPtr id, UIntPtr data);
    [DllImport("comctl32.dll")] static extern bool RemoveWindowSubclass(IntPtr window, Proc proc, UIntPtr id);
    [DllImport("comctl32.dll")] static extern IntPtr DefSubclassProc(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("shell32.dll")] static extern void DragAcceptFiles(IntPtr window, bool allow);
    [DllImport("shell32.dll",CharSet=CharSet.Unicode)] static extern uint DragQueryFileW(IntPtr drop,uint index,StringBuilder path,uint length);
    [DllImport("shell32.dll")] static extern bool DragQueryPoint(IntPtr drop,out Point pos);
    [DllImport("shell32.dll")] static extern void DragFinish(IntPtr drop);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window,out Bounds rect);
    readonly UIntPtr id = new UIntPtr(0x4e53);
    readonly Proc callback;
    IntPtr hwnd;
#endif
    public MascotFileDrop(IntPtr window)
    {
#if UNITY_STANDALONE_WIN && !UNITY_EDITOR
        callback = OnMessage;
        if(window != IntPtr.Zero && SetWindowSubclass(window,callback,id,UIntPtr.Zero)){
            hwnd=window;
            DragAcceptFiles(hwnd,true);
        } else UnityEngine.Debug.LogWarning("[Mascot] 파일 드롭 창 연결 실패");
#endif
    }
#if UNITY_STANDALONE_WIN && !UNITY_EDITOR
    IntPtr OnMessage(IntPtr window,uint message,IntPtr wParam,IntPtr lParam,UIntPtr subclass,UIntPtr data)
    {
        if(message!=0x233) return DefSubclassProc(window,message,wParam,lParam);
        try {
            if(!DragQueryPoint(wParam,out var p) || !GetClientRect(window,out var rect) || rect.Right<=0 || rect.Bottom<=0) return IntPtr.Zero;
            string file=null;
            if(DragQueryFileW(wParam,uint.MaxValue,null,0)==1){
                var name=new StringBuilder((int)DragQueryFileW(wParam,0,null,0)+1);
                DragQueryFileW(wParam,0,name,(uint)name.Capacity);
                file=name.ToString();
            }
            Pending.Enqueue(new Drop { Path=file, X=(float)p.X/rect.Right,Y=(float)p.Y/rect.Bottom });
        } finally { DragFinish(wParam); }
        return IntPtr.Zero;
    }
#endif
    public void Dispose()
    {
#if UNITY_STANDALONE_WIN && !UNITY_EDITOR
        if(hwnd==IntPtr.Zero)return;
        DragAcceptFiles(hwnd,false);
        RemoveWindowSubclass(hwnd,callback,id);
        hwnd=IntPtr.Zero;
#endif
    }
}
