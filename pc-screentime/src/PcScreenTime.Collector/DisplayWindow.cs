using System.ComponentModel;
using System.Runtime.InteropServices;

namespace PcScreenTime.Collector;

// 只创建隐藏窗口句柄，不显示窗体，也不占用任务栏。
internal sealed class DisplayWindow(Action<bool> onDisplayOff) : Form
{
    private static readonly Guid ConsoleDisplayState = new("6FE69556-704A-47A0-8F24-C28D936FDA47");
    private nint _registration;

    internal void Register()
    {
        _registration = RegisterPowerSettingNotification(Handle, in ConsoleDisplayState, 0);
        if (_registration == 0) throw new Win32Exception();
    }

    protected override void WndProc(ref Message m)
    {
        const int WmPowerBroadcast = 0x0218, PowerSettingChange = 0x8013;
        if (m.Msg == WmPowerBroadcast && m.WParam == PowerSettingChange && m.LParam != 0
            && Marshal.PtrToStructure<Guid>(m.LParam) == ConsoleDisplayState
            && Marshal.ReadInt32(m.LParam, 16) >= sizeof(int))
        {
            // POWERBROADCAST_SETTING = GUID + DWORD DataLength + BYTE Data[]。
            onDisplayOff(Marshal.ReadInt32(m.LParam, 20) == 0);
            m.Result = 1;
            return;
        }
        base.WndProc(ref m);
    }

    protected override void OnHandleDestroyed(EventArgs e)
    {
        if (_registration != 0) UnregisterPowerSettingNotification(_registration);
        _registration = 0;
        base.OnHandleDestroyed(e);
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern nint RegisterPowerSettingNotification(nint hwnd, in Guid setting, uint flags);
    [DllImport("user32.dll")]
    private static extern bool UnregisterPowerSettingNotification(nint handle);
}
