using PcScreenTime.Core.Engine;
using PcScreenTime.Core.Models;

namespace PcScreenTime.Core.Tests;

public class DetailFlowBuilderTests
{
    private const long BaseMs = 1_700_000_000_000L;
    private static long Min(long m) => BaseMs + m * 60_000L;
    private static long Sec(long s) => BaseMs + s * 1_000L;

    private static ActivityRecord Slice(string proc, string title, long startMs, long endMs, long id = 1) =>
        new(id, proc, proc, "", title, startMs, endMs);

    [Fact]
    public void FiltersDesktopTaskbarAndLockScreenNoise()
    {
        var session = new UsageSession(Min(0), Min(10), [
            Slice("explorer", "桌面", Min(0), Min(3), 1),
            Slice("LockApp", "锁屏", Min(3), Min(5), 2),
            Slice("ShellExperienceHost", "任务栏", Min(5), Min(7), 3),
            Slice("SearchHost", "搜索", Min(7), Min(10), 4)
        ]);
        Assert.Empty(DetailFlowBuilder.Build([session]));
    }

    [Fact]
    public void KeepsSingleAppIntactAcrossTitleSwitchesAndShellInterruptions()
    {
        var session = new UsageSession(Min(0), Min(25), [
            Slice("chrome", "文档 A", Min(0), Min(8), 1),
            Slice("explorer", "任务栏", Min(8), Min(8) + 2000, 2),
            Slice("chrome", "文档 B", Min(8) + 2000, Min(25), 3)
        ]);
        var groups = DetailFlowBuilder.Build([session]);
        var group = Assert.Single(groups);
        Assert.Equal(Min(0), group.StartMs);
        Assert.Equal(Min(25), group.EndMs);
        Assert.Equal(2, group.Slices.Count);
        Assert.Equal(25 * 60_000L - 2000L, group.ActiveDurationMs);
    }

    [Fact]
    public void AbsorbsShortTailBeforeGapAndShortHeadAfterGapWhileKeepingSporadicSolo()
    {
        var sessions = new[]
        {
            // 00:00-00:08 连续使用 + 短暂离开1分钟 + 00:09-00:10 短残尾（空档左边）-> 合并进上一行
            new UsageSession(Min(0), Min(8), [Slice("code", "写码", Min(0), Min(8), 1)]),
            new UsageSession(Min(9), Min(10), [Slice("qq", "回复", Min(9), Min(10), 2)]),
            // 隔 40 分钟大空档后的孤立零星查看（00:50-00:51）-> 独占一行
            new UsageSession(Min(50), Min(51), [Slice("chrome", "瞄一眼", Min(50), Min(51), 3)]),
            // 再隔 49 分钟大空档后：短开头（01:40-01:41，空档右边）+ 短停顿1分钟 + 01:42-01:52 连续使用 -> 合并进下一行
            new UsageSession(Min(100), Min(101), [Slice("qq", "看消息", Min(100), Min(101), 4)]),
            new UsageSession(Min(102), Min(112), [Slice("code", "编码", Min(102), Min(112), 5)])
        };

        var groups = DetailFlowBuilder.Build(sessions);
        Assert.Equal(3, groups.Count);
        Assert.Equal((Min(0), Min(10), 9 * 60_000L), (groups[0].StartMs, groups[0].EndMs, groups[0].ActiveDurationMs));
        Assert.Equal((Min(50), Min(51), 60_000L), (groups[1].StartMs, groups[1].EndMs, groups[1].ActiveDurationMs));
        Assert.Equal((Min(100), Min(112), 11 * 60_000L), (groups[2].StartMs, groups[2].EndMs, groups[2].ActiveDurationMs));
    }

    [Fact]
    public void RequiresFullFiveMinutesActiveDurationBeforeSplittingAndAbsorbsShortClusterTail()
    {
        var session = new UsageSession(Min(0), Min(12), [
            Slice("app1", "A", Sec(0), Sec(140), 1),
            Slice("app2", "B", Sec(180), Sec(330), 2), // 跨度 330s，但有效活跃仅 290s (<300s)，不应提前切行
            Slice("app3", "C", Sec(330), Sec(420), 3), // 累计活跃 380s (>=300s)，此处封口
            Slice("app4", "D", Sec(420), Sec(540), 4)  // 仅剩 120s 残尾 (<300s)，并入上一行
        ]);
        var groups = DetailFlowBuilder.Build([session]);
        var single = Assert.Single(groups);
        Assert.Equal(4, single.Slices.Count);
        Assert.Equal(500_000L, single.ActiveDurationMs);
    }

    [Fact]
    public void FullDayRapidSwitchingAndSporadicBurstsNeverExceed288Rows()
    {
        var slices = Enumerable.Range(0, 1440)
            .Select(m => Slice($"app{m % 7}", $"窗口{m}", Min(m), Min(m + 1), m + 1))
            .ToArray();
        var groups = DetailFlowBuilder.Build([new UsageSession(Min(0), Min(1440), slices)]);
        Assert.Equal(288, groups.Count);
        Assert.Equal(1440 * 60_000L, groups.Sum(g => g.ActiveDurationMs));
        Assert.All(groups, g => Assert.True(g.ActiveDurationMs >= DetailFlowBuilder.MinRowActiveMs));

        // 每次使用 10 秒且中间纯空档恰好 5 分钟（步长 310 秒），各自作为零星亮屏独占一行且严格 <= 288 行
        var sporadic = Enumerable.Range(0, 278)
            .Select(i =>
            {
                long start = BaseMs + i * 310_000L;
                return new UsageSession(start, start + 10_000L, [Slice("qq", "消息", start, start + 10_000L, i + 1)]);
            })
            .ToArray();
        var sporadicGroups = DetailFlowBuilder.Build(sporadic);
        Assert.Equal(278, sporadicGroups.Count);
        Assert.True(sporadicGroups.Count <= 288);
    }

    [Fact]
    public void SplitBrowserSitesEnforces288RowCapAndNormalizesProcessCasing()
    {
        // 400 次 10 秒交替切站（混合浏览器进程大小写）：按 5 分钟累计活跃切行，严格 <= 288 行。
        var rapid = Enumerable.Range(0, 400)
            .Select(i => Slice(
                i % 2 == 0 ? "Chrome.exe" : "CHROME",
                i % 2 == 0 ? $"视频{i}_哔哩哔哩_bilibili - Google Chrome" : $"电影{i} - YouTube - Google Chrome",
                Sec(i * 10L), Sec((i + 1) * 10L), i + 1))
            .ToArray();
        var rapidGroups = DetailFlowBuilder.Build([new UsageSession(Sec(0), Sec(4000), rapid)], splitBrowserSites: true);
        Assert.Equal(13, rapidGroups.Count);
        Assert.True(rapidGroups.Count <= 288);
        Assert.Equal(4000_000L, rapidGroups.Sum(g => g.ActiveDurationMs));
        Assert.All(rapidGroups, g => Assert.True(g.ActiveDurationMs >= DetailFlowBuilder.MinRowActiveMs));

        // 全天 1440 分钟每分钟交替切站，依然严格 <= 288 行。
        var fullDay = Enumerable.Range(0, 1440)
            .Select(m => Slice(
                "msedge.exe",
                m % 2 == 0 ? $"文章{m} - 知乎 - Microsoft Edge" : $"仓库{m} - GitHub - Microsoft Edge",
                Min(m), Min(m + 1), m + 1))
            .ToArray();
        var fullDayGroups = DetailFlowBuilder.Build([new UsageSession(Min(0), Min(1440), fullDay)], splitBrowserSites: true);
        Assert.Equal(288, fullDayGroups.Count);
        Assert.Equal(1440 * 60_000L, fullDayGroups.Sum(g => g.ActiveDurationMs));

        // 同浏览器不同进程大小写、同站点连续片段归为同一原子块不拆行。
        var sameSite = new UsageSession(Min(0), Min(20), [
            Slice("Chrome.EXE", "教程一_哔哩哔哩_bilibili - Google Chrome", Min(0), Min(10), 1),
            Slice("chrome", "教程二 - bilibili - Google Chrome", Min(10), Min(20), 2)
        ]);
        var merged = DetailFlowBuilder.Build([sameSite], splitBrowserSites: true);
        var single = Assert.Single(merged);
        Assert.Equal(2, single.Slices.Count);
        Assert.Equal(20 * 60_000L, single.ActiveDurationMs);
    }
}
