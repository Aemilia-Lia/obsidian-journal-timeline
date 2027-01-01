using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using PcScreenTime.Core.Engine;

namespace PcScreenTime.Collector;

internal sealed class ForegroundWatcher : IDisposable
{
    private const uint Foreground = 0x0003, NameChange = 0x800C;
    private readonly WinEventProc _callback;
    private readonly nint _focusHook;
    private readonly nint _titleHook;

    internal ForegroundWatcher(Action<nint, bool> changed)
    {
        // WINEVENT_OUTOFCONTEXT 把两个回调投递到安装钩子的消息线程。
        _callback = (_, kind, hwnd, obj, child, _, _) =>
        {
            if (kind == NameChange && (obj != 0 || child != 0 || hwnd == 0)) return;
            if (hwnd != GetForegroundWindow()) return;
            try { changed(hwnd, kind == NameChange); }
            catch (Exception error) { Program.LogFailure(error); }
        };
        _focusHook = SetWinEventHook(Foreground, Foreground, 0, _callback, 0, 0, 0);
        if (_focusHook == 0) throw new Win32Exception();
        _titleHook = SetWinEventHook(NameChange, NameChange, 0, _callback, 0, 0, 0);
        if (_titleHook == 0)
        {
            var error = new Win32Exception();
            Dispose();
            throw error;
        }
    }

    public void Dispose()
    {
        if (_focusHook != 0) UnhookWinEvent(_focusHook);
        if (_titleHook != 0) UnhookWinEvent(_titleHook);
        GC.KeepAlive(_callback);
    }

    internal static string Title(nint hwnd)
    {
        var buffer = new StringBuilder(GetWindowTextLength(hwnd) + 1);
        GetWindowText(hwnd, buffer, buffer.Capacity);
        return buffer.ToString();
    }

    internal static string ClassName(nint hwnd)
    {
        var buffer = new StringBuilder(256);
        GetClassName(hwnd, buffer, buffer.Capacity);
        return buffer.ToString();
    }

    internal static bool CoversScreen(nint hwnd, string process, string title)
    {
        if (hwnd == 0 || hwnd == GetShellWindow() || hwnd == GetDesktopWindow()
            || ClassName(hwnd) is "Progman" or "WorkerW" or "Shell_TrayWnd" or "Shell_SecondaryTrayWnd"
            || TimelineAggregator.IsSystemShellProcess(process, title)
            || !GetWindowRect(hwnd, out var rect)) return false;
        var bounds = Screen.FromHandle(hwnd).Bounds;
        return rect.Left <= bounds.Left && rect.Top <= bounds.Top
            && rect.Right >= bounds.Right && rect.Bottom >= bounds.Bottom;
    }

    internal static long IdleMilliseconds()
    {
        var input = new LastInput { Size = (uint)Marshal.SizeOf<LastInput>() };
        if (!GetLastInputInfo(ref input)) return 0;
        // 两边都是 DWORD，按模 2^32 相减，跨越系统运行 49.7 天时仍有效。
        return unchecked(GetTickCount() - input.Time);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct LastInput { public uint Size, Time; }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }

    private delegate void WinEventProc(nint hook, uint kind, nint hwnd, int obj, int child, uint thread, uint time);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern nint SetWinEventHook(uint min, uint max, nint module, WinEventProc callback,
        uint process, uint thread, uint flags);
    [DllImport("user32.dll")]
    private static extern bool UnhookWinEvent(nint hook);
    [DllImport("user32.dll")]
    internal static extern nint GetForegroundWindow();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowTextLength(nint hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(nint hwnd, StringBuilder text, int count);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(nint hwnd, StringBuilder name, int count);
    [DllImport("user32.dll")]
    private static extern bool GetLastInputInfo(ref LastInput input);
    [DllImport("kernel32.dll")]
    private static extern uint GetTickCount();
    [DllImport("user32.dll")]
    private static extern nint GetDesktopWindow();
    [DllImport("user32.dll")]
    private static extern nint GetShellWindow();
    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(nint hwnd, out Rect rect);
}
