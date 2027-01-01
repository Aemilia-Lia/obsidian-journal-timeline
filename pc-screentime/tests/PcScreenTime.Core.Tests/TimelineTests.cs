using PcScreenTime.Core.Engine;
using PcScreenTime.Core.Models;

namespace PcScreenTime.Core.Tests;

public class TimelineTests
{
    private static readonly DateOnly Epoch = new(1970, 1, 1);
    private static readonly Dictionary<string, AppMetadata> NoMetadata = new();

    private static ActivityRecord Slice(long start, long end, string process = "app", string title = "文稿") =>
        new(0, process, "软件", "", title, start, end);

    private static DayTimeline Build(ActivityRecord[] slices, QueryFilter? filter = null) =>
        TimelineAggregator.BuildDayTimeline(Epoch, slices, NoMetadata, filter, TimeZoneInfo.Utc);

    [Fact]
    public void SessionGapIsStrictAndDoesNotInflateActiveTime()
    {
        var day = Build([Slice(369_999, 374_999), Slice(0, 5_000), Slice(184_999, 189_999)]);
        Assert.Equal(2, day.SessionCount);
        Assert.Equal(2, day.Sessions[0].Slices.Count);
        Assert.Equal(189_999, day.Sessions[0].DurationMs);
        Assert.Equal(189_999, day.LongestSessionMs);
        Assert.Equal(15_000, day.TotalActiveMs);
        Assert.Equal(2, Assert.Single(day.AppRankings).SessionCount);
    }

    [Fact]
    public void DayBoundariesAndOverlapsAreCountedOnceAcrossAllRankings()
    {
        const long end = 86_400_000;
        var day = Build([
            Slice(-10_000, 0), Slice(-5_000, 10_000), Slice(2_000, 7_000, "nested"),
            Slice(5_000, 15_000, "other"), Slice(5_000, 15_000, "other"),
            Slice(end - 3_000, end + 4_000), Slice(end, end + 5_000)
        ]);
        Assert.Equal("1970-01-01", day.DateKey);
        Assert.Equal(0, day.Slices[0].StartMs);
        Assert.Equal(end, day.Slices[^1].EndMs);
        Assert.Equal(3, day.Slices.Count);
        Assert.Equal(18_000, day.TotalActiveMs);
        Assert.Equal(13_000, day.AppRankings[0].TotalDurationMs);
        Assert.Equal(5_000, day.AppRankings[1].TotalDurationMs);
        Assert.Equal(day.TotalActiveMs, day.AppRankings.Sum(a => a.TotalDurationMs));
        Assert.Equal(day.TotalActiveMs, day.AppRankings.SelectMany(a => a.TitleBreakdown).Sum(t => t.TotalDurationMs));
    }

    [Theory]
    [InlineData("ShellExperienceHost.exe", "Shell")]
    [InlineData("StartMenuExperienceHost", "开始")]
    [InlineData("searchhost", "搜索")]
    [InlineData("searchapp", "")]
    [InlineData("lockapp", "锁定")]
    [InlineData("textinputhost", "键盘")]
    [InlineData("screenclippinghost", "截图")]
    [InlineData("EXPLORER.EXE", "  ")]
    [InlineData("explorer", "Program Manager")]
    [InlineData("explorer", "任务栏")]
    [InlineData("explorer", "桌面")]
    public void RecognizesShellNoise(string process, string title) =>
        Assert.True(TimelineAggregator.IsSystemShellProcess(process, title));

    [Fact]
    public void FiltersShellAndShortSlicesIndependentlyButKeepsFolderAtThreshold()
    {
        ActivityRecord[] raw = [
            Slice(0, 9_000, "lockapp"), Slice(9_000, 12_000, "explorer", ""),
            Slice(12_000, 14_999, "explorer", "下载"), Slice(15_000, 18_000, "Explorer.EXE", "文档")
        ];
        var day = Build(raw);
        Assert.Equal("文档", Assert.Single(day.Slices).WindowTitle);
        Assert.Equal(1, Assert.Single(day.AppRankings).FilteredShortCount);
        Assert.Equal(3_000, day.TotalActiveMs);
        Assert.Equal(3, Build(raw, new(HideSystemShell: false)).Slices.Count);
        Assert.Equal(4, Build(raw, new(0, false)).Slices.Count);
    }

    [Fact]
    public void TitleRatiosUseAppDurationAndNormalizeWhitespace()
    {
        var day = Build([
            Slice(0, 5_000, title: ""), Slice(5_000, 11_000),
            Slice(11_000, 14_000, title: "  "), Slice(14_000, 20_000, "APP.EXE"),
            Slice(20_000, 30_000, "other")
        ]);
        Assert.Collection(day.AppRankings[0].TitleBreakdown,
            t => Assert.Equal(new TitleUsageStat("文稿", 12_000, 2, .6), t),
            t => Assert.Equal(new TitleUsageStat("（无标题窗口）", 8_000, 2, .4), t));
    }

    [Fact]
    public void MergesContiguousPeriodicFlushesIntoSingleTitleSwitch()
    {
        const long segmentMs = 600_000;
        var slices = Enumerable.Range(0, 7)
            .Select(i => Slice(i * segmentMs, (i + 1) * segmentMs, "code", "Program.cs"))
            .ToArray();

        var day = Build(slices);
        var title = Assert.Single(Assert.Single(day.AppRankings).TitleBreakdown);
        Assert.Equal(new TitleUsageStat("Program.cs", 7 * segmentMs, 1, 1.0), title);
    }

    [Fact]
    public void MergesShortTailSegmentBeforeShortSliceFiltering()
    {
        var day = Build([
            Slice(0, 599_000, "code", "Program.cs"),
            Slice(599_000, 600_000, "CODE.EXE", "Program.cs"),
            Slice(600_000, 1_200_000, "code", "Program.cs")
        ]);

        Assert.Equal(1_200_000, day.TotalActiveMs);
        var mergedSlice = Assert.Single(day.Slices);
        Assert.Equal((0L, 1_200_000L), (mergedSlice.StartMs, mergedSlice.EndMs));
        var app = Assert.Single(day.AppRankings);
        Assert.Equal(1_200_000, app.TotalDurationMs);
        Assert.Equal(0, app.FilteredShortCount);
        var title = Assert.Single(app.TitleBreakdown);
        Assert.Equal(new TitleUsageStat("Program.cs", 1_200_000, 1, 1.0), title);

        // 末尾 1 秒短尾段后切换其他软件时同样保留尾段时长，独立短切仍被过滤计次。
        var withTailSwitch = Build([
            Slice(0, 599_000, "code", "Program.cs"),
            Slice(599_000, 600_000, "code", "Program.cs"),
            Slice(600_000, 605_000, "browser", "文档"),
            Slice(610_000, 611_500, "code", "弹窗")
        ]);
        var codeApp = withTailSwitch.AppRankings.Single(a => a.ProcessName == "code");
        Assert.Equal(600_000, codeApp.TotalDurationMs);
        Assert.Equal(1, codeApp.FilteredShortCount);
        Assert.Equal(new TitleUsageStat("Program.cs", 600_000, 1, 1.0), Assert.Single(codeApp.TitleBreakdown));
    }

    [Fact]
    public void CountsNewTitleSwitchAfterOtherTitleOtherAppOrGap()
    {
        var day = Build([
            Slice(0, 600_000, "app", "标题甲"),
            Slice(600_000, 700_000, "app", "临时窗口"),
            Slice(700_000, 1_300_000, "app", "标题甲"),
            Slice(1_300_000, 1_900_000, "app", "标题乙"),
            Slice(1_900_000, 2_000_000, "other", "其他应用"),
            Slice(2_000_000, 2_600_000, "app", "标题乙"),
            Slice(2_600_000, 3_200_000, "app", "标题丙"),
            Slice(3_201_000, 3_801_000, "app", "标题丙")
        ]);

        var breakdown = day.AppRankings.Single(a => a.ProcessName == "app").TitleBreakdown
            .ToDictionary(t => t.WindowTitle);
        Assert.Equal(2, breakdown["标题甲"].SwitchCount);
        Assert.Equal(1_200_000, breakdown["标题甲"].TotalDurationMs);
        Assert.Equal(2, breakdown["标题乙"].SwitchCount);
        Assert.Equal(1_200_000, breakdown["标题乙"].TotalDurationMs);
        Assert.Equal(2, breakdown["标题丙"].SwitchCount);
        Assert.Equal(1_200_000, breakdown["标题丙"].TotalDurationMs);
    }

    [Fact]
    public void SundayCrossingYearUsesPreviousMondayAndIncludesShortOnlyDayInWeekCounts()
    {
        var sunday = new DateOnly(2027, 1, 3);
        var monday = new DateOnly(2026, 12, 28);
        var queries = new List<DateOnly>();
        IReadOnlyList<ActivityRecord> Query(DateOnly date)
        {
            queries.Add(date);
            long ms = (date.DayNumber - Epoch.DayNumber) * 86_400_000L;
            if (date == monday) return [Slice(ms, ms + 2_999)];
            if (date == sunday) return [Slice(ms, ms + 4_000)];
            return [];
        }
        var week = TimelineAggregator.BuildWeekSummary(sunday, Query, NoMetadata, timeZone: TimeZoneInfo.Utc);
        Assert.Equal(monday, week.Monday);
        Assert.Equal(Enumerable.Range(0, 7).Select(monday.AddDays), queries);
        Assert.Empty(week.Days[0].AppRankings);
        Assert.Equal(0, week.Days[0].LongestSessionMs);
        Assert.Equal(4_000, week.TotalActiveMs);
        Assert.Equal(1, Assert.Single(week.AppRankings).FilteredShortCount);
        var next = TimelineAggregator.BuildWeekSummary(sunday.AddDays(1), _ => [], NoMetadata);
        Assert.Equal(sunday.AddDays(1), next.Monday);
        Assert.Empty(next.AppRankings);
    }

    [Theory]
    [InlineData(3, 8, 23)]
    [InlineData(11, 1, 25)]
    public void UsesLocalMidnightsOnDaylightSavingTransitions(int month, int day, int hours)
    {
        var zone = TimeZoneInfo.FindSystemTimeZoneById("Pacific Standard Time");
        var result = TimelineAggregator.BuildDayTimeline(new(2026, month, day),
            [Slice(0, long.MaxValue)], NoMetadata, timeZone: zone);
        Assert.Equal(hours * 3_600_000L, result.DayEndMs - result.DayStartMs);
        Assert.Equal(hours * 3_600_000L, result.TotalActiveMs);
    }

    [Theory]
    [InlineData(0, "0秒", "0秒")]
    [InlineData(5_999, "5秒", "5秒")]
    [InlineData(125_000, "2分钟5秒", "2分")]
    [InlineData(3_661_000, "1小时1分钟1秒", "1小时1分")]
    [InlineData(90_000_000, "25小时", "25小时")]
    public void FormatsChineseDuration(long ms, string full, string compact)
    {
        Assert.Equal(full, TimelineAggregator.FormatDuration(ms));
        Assert.Equal(compact, TimelineAggregator.FormatShortDuration(ms));
    }
}
