using System.Diagnostics;
using System.IO;
using PcScreenTime.Core.Config;

namespace PcScreenTime.Viewer.Services;

public static class CollectorStatusChecker
{
    private const string CollectorExeName = "PcScreenTime.Collector.exe";

    public static bool IsCollectorRunning()
    {
        try
        {
            if (!Mutex.TryOpenExisting(AppPaths.CollectorMutexName(), out var instance)) return false;
            instance.Dispose();
            return true;
        }
        catch (UnauthorizedAccessException)
        {
            return true;
        }
    }

    public static string? ResolveCollectorExecutablePath(string? baseDirectory = null)
    {
        string root = string.IsNullOrWhiteSpace(baseDirectory) ? AppContext.BaseDirectory : baseDirectory;
        if (string.IsNullOrWhiteSpace(root)) return null;

        var current = new DirectoryInfo(root);
        string sameDir = Path.Combine(current.FullName, CollectorExeName);
        if (File.Exists(sameDir)) return sameDir;

        for (var dir = current; dir?.Parent?.Parent != null; dir = dir.Parent)
        {
            if (!dir.Name.Equals("bin", StringComparison.OrdinalIgnoreCase)
                || !dir.Parent.Name.Equals("PcScreenTime.Viewer", StringComparison.OrdinalIgnoreCase))
                continue;

            string sibling = Path.Combine(
                dir.Parent.Parent.FullName,
                "PcScreenTime.Collector",
                "bin",
                Path.GetRelativePath(dir.FullName, current.FullName),
                CollectorExeName);
            if (File.Exists(sibling)) return sibling;
            break;
        }

        return null;
    }

    public static bool TryEnsureCollectorRunning(string? baseDirectory = null, int waitMs = 600)
    {
        if (IsCollectorRunning()) return true;

        string? exePath = ResolveCollectorExecutablePath(baseDirectory);
        if (string.IsNullOrWhiteSpace(exePath)) return false;

        try
        {
            var startInfo = new ProcessStartInfo(exePath)
            {
                WorkingDirectory = Path.GetDirectoryName(exePath) ?? AppContext.BaseDirectory,
                UseShellExecute = false,
                CreateNoWindow = true,
            };

            string? rawDataDir = Environment.GetEnvironmentVariable("PCSCREENTIME_DATA_DIR");
            if (!string.IsNullOrWhiteSpace(rawDataDir))
            {
                startInfo.Environment["PCSCREENTIME_DATA_DIR"] = AppPaths.GetDataDirectory();
            }

            using var process = Process.Start(startInfo);
            if (process is null) return IsCollectorRunning();

            int remaining = Math.Max(0, waitMs);
            while (remaining > 0)
            {
                if (IsCollectorRunning()) return true;
                int step = Math.Min(50, remaining);
                Thread.Sleep(step);
                remaining -= step;
            }
        }
        catch
        {
            // 启动失败不影响查看器正常打开。
        }

        return IsCollectorRunning();
    }
}
