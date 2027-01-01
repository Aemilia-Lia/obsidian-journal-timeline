namespace PcScreenTime.Core.Models;

public record ActivityRecord(long Id, string ProcessName, string DisplayName, string ExecutablePath,
    string WindowTitle, long StartMs, long EndMs)
{
    public long DurationMs => EndMs - StartMs;

    public static string NormalizeProcessName(string name)
    {
        var process = name.Trim().ToLowerInvariant();
        return process.EndsWith(".exe", StringComparison.Ordinal) ? process[..^4] : process;
    }
}

public record AppMetadata(string ProcessName, string DisplayName, string ExecutablePath,
    string? IconPath, long UpdatedAtMs);
