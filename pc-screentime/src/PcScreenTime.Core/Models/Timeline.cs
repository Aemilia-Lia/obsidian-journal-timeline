namespace PcScreenTime.Core.Models;

public record TitleUsageStat(string WindowTitle, long TotalDurationMs, int SwitchCount, double Ratio);

public record AppUsageStat(string ProcessName, string DisplayName, string? IconPath, long TotalDurationMs,
    int SessionCount, int FilteredShortCount, IReadOnlyList<TitleUsageStat> TitleBreakdown);

public record UsageSession(long StartMs, long EndMs, IReadOnlyList<ActivityRecord> Slices)
{
    // 会话跨度含合并的短间隔，活跃时长只累计去重后的切片。
    public long DurationMs => EndMs - StartMs;
}

public record DayTimeline(string DateKey, long DayStartMs, long DayEndMs, IReadOnlyList<UsageSession> Sessions,
    IReadOnlyList<ActivityRecord> Slices, long TotalActiveMs, long LongestSessionMs,
    int SessionCount, IReadOnlyList<AppUsageStat> AppRankings);

public record WeekSummary(DateOnly Monday, IReadOnlyList<DayTimeline> Days, long TotalActiveMs,
    IReadOnlyList<AppUsageStat> AppRankings);

public record QueryFilter(long MinSliceDurationMs = 3_000, bool HideSystemShell = true,
    long SessionMergeGapMs = 180_000);
