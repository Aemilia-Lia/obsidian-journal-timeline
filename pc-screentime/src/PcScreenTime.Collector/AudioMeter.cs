using System.Runtime.InteropServices;

namespace PcScreenTime.Collector;

internal static class AudioMeter
{
    // 每次判定重新获取默认输出，兼容运行中切换耳机。接口仅声明使用到的 vtable 前缀。
    internal static bool IsPlaying() => TryGetPeak(out float peak) && peak > 0.001f;

    internal static bool TryGetPeak(out float peak)
    {
        peak = 0;
        IMMDeviceEnumerator? devices = null;
        IMMDevice? output = null;
        object? meter = null;
        try
        {
            devices = (IMMDeviceEnumerator)new MMDeviceEnumerator();
            devices.GetDefaultAudioEndpoint(0 /* eRender */, 1 /* eMultimedia */, out output);
            var iid = typeof(IAudioMeterInformation).GUID;
            output.Activate(ref iid, 23 /* CLSCTX_ALL */, 0, out meter);
            ((IAudioMeterInformation)meter).GetPeakValue(out peak);
            return true;
        }
        catch (Exception) { return false; }
        finally
        {
            if (meter != null) Marshal.ReleaseComObject(meter);
            if (output != null) Marshal.ReleaseComObject(output);
            if (devices != null) Marshal.ReleaseComObject(devices);
        }
    }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    private class MMDeviceEnumerator { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        void EnumAudioEndpoints(int flow, uint mask, out nint devices);
        void GetDefaultAudioEndpoint(int flow, int role, out IMMDevice endpoint);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        void Activate(ref Guid iid, uint context, nint parameters, [MarshalAs(UnmanagedType.IUnknown)] out object instance);
    }

    [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioMeterInformation
    {
        void GetPeakValue(out float peak);
    }
}
