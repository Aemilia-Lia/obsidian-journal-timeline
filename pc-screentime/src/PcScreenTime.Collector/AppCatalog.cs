using System.Diagnostics;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;
using PcScreenTime.Core.Config;
using PcScreenTime.Core.Models;
using PcScreenTime.Core.Storage;

namespace PcScreenTime.Collector;

internal sealed class AppCatalog(ScreenTimeDatabase database)
{
    private readonly Dictionary<string, AppMetadata> _cache = new(StringComparer.OrdinalIgnoreCase);

    internal AppMetadata? Resolve(nint hwnd, long now)
    {
        GetWindowThreadProcessId(hwnd, out uint pid);
        if (pid == 0) return null;
        string path = ImagePath(pid);
        string process = ProcessName(pid, path);
        if (process == "applicationframehost")
        {
            EnumChildWindows(hwnd, (child, _) =>
            {
                if (ForegroundWatcher.ClassName(child) != "Windows.UI.Core.CoreWindow") return true;
                GetWindowThreadProcessId(child, out uint appPid);
                if (appPid == 0 || appPid == pid) return true;
                string appPath = ImagePath(appPid);
                string name = ProcessName(appPid, appPath);
                if (name.Length == 0) return true;
                (path, process) = (appPath, name);
                return false;
            }, 0);
        }

        if (process.Length == 0) return null;
        if (_cache.TryGetValue(process, out var known)
            && (path.Length == 0 || (string.Equals(path, known.ExecutablePath, StringComparison.OrdinalIgnoreCase)
                && (known.IconPath == null || HasIcon(known.IconPath)))))
            return known;

        string display = process;
        string? icon = null;
        if (path.Length != 0 && !path.StartsWith(@"\\", StringComparison.Ordinal))
        {
            try
            {
                var info = FileVersionInfo.GetVersionInfo(path);
                if (!string.IsNullOrWhiteSpace(info.FileDescription)) display = info.FileDescription.Trim();
                else if (!string.IsNullOrWhiteSpace(info.ProductName)) display = info.ProductName.Trim();
            }
            catch (Exception) { /* 进程可能已退出或没有版本信息。 */ }
            icon = GetIcon(process, path);
        }

        var app = new AppMetadata(process, display, path, icon, now);
        database.UpsertAppMetadata(app);
        return _cache[process] = app;
    }

    private static bool HasIcon(string file)
    {
        try { return File.Exists(file) && new FileInfo(file).Length > 0; }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }

    private static string? GetIcon(string process, string path)
    {
        string? temp = null;
        try
        {
            string directory = AppPaths.GetIconsDirectory();
            string file = Path.Combine(directory, process + ".png");
            if (HasIcon(file)) return file;
            using var icon = Icon.ExtractAssociatedIcon(path);
            if (icon == null) return null;
            using var bitmap = icon.ToBitmap();
            temp = Path.Combine(directory, Path.GetRandomFileName());
            using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                bitmap.Save(stream, ImageFormat.Png);
            File.Move(temp, file, overwrite: true);
            return file;
        }
        catch (Exception)
        {
            if (temp != null)
            {
                try { File.Delete(temp); }
                catch (Exception) { /* 清理失败不影响采集。 */ }
            }
            return null;
        }
    }

    private static string ProcessName(uint pid, string path)
    {
        if (path.Length != 0) return Path.GetFileNameWithoutExtension(path).Trim().ToLowerInvariant();
        try
        {
            using var process = Process.GetProcessById((int)pid);
            return process.ProcessName.Trim().ToLowerInvariant();
        }
        catch (Exception) { return ""; }
    }

    private static string ImagePath(uint pid)
    {
        const uint QueryLimitedInformation = 0x1000;
        using var handle = OpenProcess(QueryLimitedInformation, false, pid);
        if (handle.IsInvalid) return "";
        int capacity = 32768;
        var buffer = new StringBuilder(capacity);
        return QueryFullProcessImageName(handle, 0, buffer, ref capacity) ? buffer.ToString() : "";
    }

    private delegate bool EnumProc(nint hwnd, nint data);
    [DllImport("user32.dll")]
    private static extern bool EnumChildWindows(nint parent, EnumProc callback, nint data);
    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(nint hwnd, out uint process);
    [DllImport("kernel32.dll")]
    private static extern SafeProcessHandle OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern bool QueryFullProcessImageName(SafeProcessHandle process, uint flags,
        StringBuilder path, ref int capacity);
}
