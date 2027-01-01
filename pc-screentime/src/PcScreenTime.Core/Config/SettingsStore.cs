using System.Text.Json;

namespace PcScreenTime.Core.Config;

public static class SettingsStore
{
    private static readonly JsonSerializerOptions Options = new()
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = true,
        RespectNullableAnnotations = true
    };

    private static T WithFileLock<T>(string target, Func<T> action, bool retry = true)
    {
        using var mutex = new Mutex(false, @"Global\PcScreenTime.Settings." + AppPaths.PathKey(target));
        try { mutex.WaitOne(); }
        catch (AbandonedMutexException) { /* 原持有者异常退出，本线程已取得互斥体。 */ }
        try
        {
            for (int attempt = 0; ; attempt++)
            {
                try { return action(); }
                catch (Exception error) when (retry && attempt < 6 && error is IOException or UnauthorizedAccessException)
                {
                    // 外部编辑器或扫描器可能暂时占用文件。重试耗尽后向调用方报告。
                    Thread.Sleep(5 << attempt);
                }
            }
        }
        finally { mutex.ReleaseMutex(); }
    }

    public static UserSettings Load(string? path = null)
    {
        var target = Path.GetFullPath(path ?? AppPaths.GetSettingsPath());
        return WithFileLock<UserSettings>(target, () =>
        {
            try
            {
                using var file = File.OpenRead(target);
                var settings = JsonSerializer.Deserialize<UserSettings>(file, Options);
                if (settings is null)
                    return new();
                return Normalize(settings);
            }
            catch (Exception error) when (error is FileNotFoundException or DirectoryNotFoundException or JsonException)
            {
                return new();
            }
        });
    }

    // 与解绑/改绑的原子替换共用同一把跨进程锁。不要在此等待底账锁或查询数据库。
    internal static T WithCurrentVault<T>(string root, Func<T> commit, T changed)
    {
        var path = AppPaths.GetSettingsPath();
        return WithFileLock(path, () => string.Equals(Load(path).DiaryVaultPath, root,
            StringComparison.OrdinalIgnoreCase) ? commit() : changed, retry: false);
    }

    public static void Save(UserSettings settings, string? path = null)
    {
        ArgumentNullException.ThrowIfNull(settings);
        var target = Path.GetFullPath(path ?? AppPaths.GetSettingsPath());
        var directory = Path.GetDirectoryName(target)!;
        Directory.CreateDirectory(directory);
        // 各写入者独立准备完整文件，只在替换和读取时互斥。
        var temp = Path.Combine(directory, Path.GetRandomFileName());
        try
        {
            File.WriteAllBytes(temp, JsonSerializer.SerializeToUtf8Bytes(Normalize(settings), Options));
            WithFileLock(target, () =>
            {
                // Windows 的覆盖移动会被仍持有旧版本的共享读句柄拒绝。
                if (File.Exists(target)) File.Replace(temp, target, null);
                else File.Move(temp, target);
                return true;
            });
        }
        finally
        {
            File.Delete(temp);
        }
    }

    private static UserSettings Normalize(UserSettings settings) => new()
    {
        IdleTimeoutSeconds = settings.IdleTimeoutSeconds <= 0 ? 300 : settings.IdleTimeoutSeconds,
        ExemptFullscreen = settings.ExemptFullscreen,
        ExemptAudioPlayback = settings.ExemptAudioPlayback,
        MinSliceDurationMs = Math.Max(0, settings.MinSliceDurationMs),
        HideSystemShell = settings.HideSystemShell,
        SessionMergeGapMs = settings.SessionMergeGapMs <= 0 ? 180_000 : settings.SessionMergeGapMs,
        DiaryVaultPath = settings.DiaryVaultPath
    };
}
