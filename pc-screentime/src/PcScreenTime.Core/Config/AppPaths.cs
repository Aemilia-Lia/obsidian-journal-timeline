using System.Security.Cryptography;
using System.Text;

namespace PcScreenTime.Core.Config;

public static class AppPaths
{
    public static string GetDataDirectory()
    {
        var path = Environment.GetEnvironmentVariable("PCSCREENTIME_DATA_DIR")?.Trim();
        if (string.IsNullOrWhiteSpace(path))
            path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PcScreenTime");

        return Directory.CreateDirectory(path).FullName;
    }

    internal static string PathKey(string path)
    {
        string canonical = Path.TrimEndingDirectorySeparator(Path.GetFullPath(path)).ToUpperInvariant();
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(canonical));
        return Convert.ToHexString(hash.AsSpan(0, 16));
    }

    public static string VaultCacheDirectory(string root) =>
        Path.Combine(GetDataDirectory(), "vaults", string.IsNullOrWhiteSpace(root) ? "unbound" : PathKey(root));

    public static string DataDirectoryKey() => PathKey(GetDataDirectory());
    public static string CollectorMutexName() => @"Global\PcScreenTime.Collector." + DataDirectoryKey();
    public static string StopEventName() => @"Local\PcScreenTime.Stop." + DataDirectoryKey();

    public static string GetDatabasePath() => Path.Combine(GetDataDirectory(), "screentime.db");
    public static string GetSettingsPath() => Path.Combine(GetDataDirectory(), "settings.json");
    public static string GetIconsDirectory() => Directory.CreateDirectory(Path.Combine(GetDataDirectory(), "icons")).FullName;
    public static string GetLogsDirectory() => Directory.CreateDirectory(Path.Combine(GetDataDirectory(), "logs")).FullName;
}
