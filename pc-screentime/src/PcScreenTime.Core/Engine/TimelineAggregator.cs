using System.Globalization;
using PcScreenTime.Core.Models;
using static PcScreenTime.Core.Models.ActivityRecord;

namespace PcScreenTime.Core.Engine;

public static class TimelineAggregator
{
    private static readonly HashSet<string> ShellTitles = new(StringComparer.OrdinalIgnoreCase)
    {
        "Program Manager", "FolderView", "Taskbar", "Desktop", "Windows Taskbar",
        "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Progman", "WorkerW", "任务栏", "桌面", "程序管理器"
    };

    public static bool IsSystemShellProcess(string processName, string windowTitle) =>
        NormalizeProcessName(processName) switch
        {
            "shellexperiencehost" or "startmenuexperiencehost" or "searchhost" or "searchapp"
                or "lockapp" or "textinputhost" or "screenclippinghost" => true,
            "explorer" => string.IsNullOrWhiteSpace(windowTitle) || ShellTitles.Contains(windowTitle.Trim()),
            _ => false
        };

    public static DayTimeline BuildDayTimeline(DateOnly date, IReadOnlyList<ActivityRecord> rawSlices,
        IReadOnlyDictionary<string, AppMetadata> metadata, QueryFilter? filter = null,
        TimeZoneInfo? timeZone = null) =>
        BuildDay(date, rawSlices, metadata, filter ?? new(), timeZone ?? TimeZoneInfo.Local, null);

    private static DayTimeline BuildDay(DateOnly date, IReadOnlyList<ActivityRecord> rawSlices,
        IReadOnlyDictionary<string, AppMetadata> metadata, QueryFilter filter,
        TimeZoneInfo zone, Dictionary<string, int>? weekShortCounts)
    {
        long start = DayStart(date, zone);
        long end = DayStart(date.AddDays(1), zone);
        var shortCounts = new Dictionary<string, int>();
        var merged = new List<ActivityRecord>();
        string? lastNormalizedTitle = null;
        long coveredUntil = start;

        // LINQ OrderBy 为稳定排序：按 StartMs 升序同时保留 QuerySlicesInRange 在裁剪到午夜前已排好的原始 (start_ms, id) 顺序，
        // 避免跨午夜更早开始的切片被裁剪到同一 StartMs 后因 Id 较大而与后开始的切片倒置。
        foreach (var raw in rawSlices.OrderBy(s => s.StartMs))
        {
            long left = Math.Max(start, raw.StartMs);
            long right = Math.Min(end, raw.EndMs);
            if (right <= left || (filter.HideSystemShell && IsSystemShellProcess(raw.ProcessName, raw.WindowTitle)))
                continue;

            // 前台同一时刻只归属一个窗口。重叠部分归先开始的有效切片，避免各榜单重复计时。
            if (right <= coveredUntil) continue;
            long effectiveStart = Math.Max(left, coveredUntil);
            var name = NormalizeProcessName(raw.ProcessName);
            var normalizedTitle = NormalizeTitle(raw.WindowTitle);
            coveredUntil = right;

            // 采集器定时分段刷盘会把同一连续窗口切成首尾紧接的片段（尾部可能仅剩 1–2 秒）；
            // 先合并同一标准化进程与归一化标题的紧接切片，再执行短切片过滤，避免误删尾段或拆碎切换次数。
            if (merged.Count > 0
                && merged[^1].EndMs == effectiveStart
                && merged[^1].ProcessName == name
                && lastNormalizedTitle == normalizedTitle)
            {
                merged[^1] = merged[^1] with { EndMs = right };
            }
            else
            {
                merged.Add(raw with { ProcessName = name, StartMs = effectiveStart, EndMs = right });
                lastNormalizedTitle = normalizedTitle;
            }
        }

        var slices = new List<ActivityRecord>(merged.Count);
        foreach (var slice in merged)
        {
            if (slice.DurationMs < filter.MinSliceDurationMs)
            {
                shortCounts[slice.ProcessName] = shortCounts.GetValueOrDefault(slice.ProcessName) + 1;
                if (weekShortCounts != null)
                    weekShortCounts[slice.ProcessName] = weekShortCounts.GetValueOrDefault(slice.ProcessName) + 1;
                continue;
            }
            slices.Add(slice);
        }

        var sessions = MergeSessions(slices, filter.SessionMergeGapMs);
        var rankings = Rank(slices, metadata, shortCounts, app => MergeSessions(app, filter.SessionMergeGapMs).Count);
        return new(date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), start, end, sessions, slices,
            slices.Sum(s => s.DurationMs), sessions.Count == 0 ? 0 : sessions.Max(s => s.DurationMs),
            sessions.Count, rankings);
    }

    public static long DayStart(DateOnly date, TimeZoneInfo zone)
    {
        // 分别换算两次本地午夜，覆盖夏令时切换的 23 / 25 小时日。
        var midnight = date.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);
        while (zone.IsInvalidTime(midnight)) midnight = midnight.AddMinutes(1);
        var offset = zone.IsAmbiguousTime(midnight)
            ? zone.GetAmbiguousTimeOffsets(midnight).Max()
            : zone.GetUtcOffset(midnight);
        return new DateTimeOffset(midnight, offset).ToUnixTimeMilliseconds();
    }

    private static List<UsageSession> MergeSessions(IEnumerable<ActivityRecord> slices, long gapMs)
    {
        var result = new List<UsageSession>();
        List<ActivityRecord> current = [];
        foreach (var slice in slices)
        {
            if (current.Count > 0 && slice.StartMs - current[^1].EndMs >= gapMs)
            {
                result.Add(new(current[0].StartMs, current[^1].EndMs, current));
                current = [];
            }
            current.Add(slice);
        }
        if (current.Count > 0)
            result.Add(new(current[0].StartMs, current[^1].EndMs, current));
        return result;
    }

    public static string NormalizeTitle(string title) =>
        string.IsNullOrWhiteSpace(title) ? "（无标题窗口）" : title;

    private static AppUsageStat[] Rank(IEnumerable<ActivityRecord> slices,
        IReadOnlyDictionary<string, AppMetadata> metadata, Dictionary<string, int> shortCounts,
        Func<IGrouping<string, ActivityRecord>, int> countSessions)
    {
        var switchCounts = new Dictionary<(string ProcessName, string Title), int>();
        ActivityRecord? previous = null;
        string? previousTitle = null;
        var orderedSlices = new List<ActivityRecord>();
        foreach (var slice in slices)
        {
            orderedSlices.Add(slice);
            var title = BrowserWindowNormalizer.NormalizeSiteOrWindow(slice.ProcessName, slice.WindowTitle);
            if (previous == null
                || previous.ProcessName != slice.ProcessName
                || previousTitle != title
                || slice.StartMs != previous.EndMs)
            {
                var key = (slice.ProcessName, title);
                switchCounts[key] = switchCounts.GetValueOrDefault(key) + 1;
            }
            previous = slice;
            previousTitle = title;
        }

        return orderedSlices.GroupBy(s => s.ProcessName).Select(app =>
        {
            metadata.TryGetValue(app.Key, out var info);
            long total = app.Sum(s => s.DurationMs);
            var titles = app.GroupBy(s => BrowserWindowNormalizer.NormalizeSiteOrWindow(s.ProcessName, s.WindowTitle))
                .Select(group =>
                {
                    long duration = group.Sum(s => s.DurationMs);
                    return new TitleUsageStat(group.Key, duration, switchCounts[(app.Key, group.Key)],
                        (double)duration / total);
                })
                .OrderByDescending(t => t.TotalDurationMs)
                .ThenBy(t => t.WindowTitle, StringComparer.Ordinal)
                .ToArray();
            return new AppUsageStat(app.Key, info?.DisplayName ?? app.First().DisplayName, info?.IconPath,
                total, countSessions(app), shortCounts.GetValueOrDefault(app.Key), titles);
        }).OrderByDescending(a => a.TotalDurationMs).ThenBy(a => a.ProcessName, StringComparer.Ordinal).ToArray();
    }

    public static WeekSummary BuildWeekSummary(DateOnly anyDateInWeek,
        Func<DateOnly, IReadOnlyList<ActivityRecord>> daySlicesProvider,
        IReadOnlyDictionary<string, AppMetadata> metadata, QueryFilter? filter = null,
        TimeZoneInfo? timeZone = null)
    {
        var monday = anyDateInWeek.AddDays(-(((int)anyDateInWeek.DayOfWeek + 6) % 7));
        var days = new List<DayTimeline>(7);
        var shortCounts = new Dictionary<string, int>();
        filter ??= new();
        timeZone ??= TimeZoneInfo.Local;
        for (int i = 0; i < 7; i++)
        {
            var date = monday.AddDays(i);
            days.Add(BuildDay(date, daySlicesProvider(date), metadata, filter, timeZone, shortCounts));
        }

        var counts = days.SelectMany(d => d.AppRankings).GroupBy(a => a.ProcessName)
            .ToDictionary(g => g.Key, g => g.Sum(a => a.SessionCount));
        var rankings = Rank(days.SelectMany(d => d.Slices), metadata, shortCounts, app => counts[app.Key]);
        return new(monday, days, days.Sum(d => d.TotalActiveMs), rankings);
    }

    public static string FormatDuration(long durationMs)
    {
        long seconds = Math.Max(0, durationMs) / 1_000;
        long hours = seconds / 3_600;
        long minutes = seconds / 60 % 60;
        return (hours > 0 ? $"{hours}小时" : "")
            + (minutes > 0 ? $"{minutes}分钟" : "")
            + (seconds < 60 || seconds % 60 > 0 ? $"{seconds % 60}秒" : "");
    }

    public static string FormatShortDuration(long durationMs)
    {
        long seconds = Math.Max(0, durationMs) / 1_000;
        if (seconds < 60) return $"{seconds}秒";
        if (seconds < 3_600) return $"{seconds / 60}分";
        long minutes = seconds / 60 % 60;
        return $"{seconds / 3_600}小时" + (minutes == 0 ? "" : $"{minutes}分");
    }
}
