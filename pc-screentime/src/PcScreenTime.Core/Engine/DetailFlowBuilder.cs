using PcScreenTime.Core.Models;

namespace PcScreenTime.Core.Engine;

public sealed record DetailFlowGroup(
    long StartMs,
    long EndMs,
    long ActiveDurationMs,
    IReadOnlyList<ActivityRecord> Slices);

public static class DetailFlowBuilder
{
    public const long MinRowActiveMs = 5 * 60 * 1000L;
    public const long GapSplitMs = 5 * 60 * 1000L;
    public const long MinRowSpanMs = MinRowActiveMs;

    /// <summary>
    /// 按统一「明细流水」口径聚合当日活跃时段：
    /// 1. 始终过滤系统桌面、任务栏、锁屏等外壳干扰项；
    /// 2. 以 >=5 分钟离线/离开空档划分活跃簇；簇内连续同应用（启用站点拆分时为同浏览器同站点）归为不可切断的原子块，以应用或站点切换为边界；
    /// 3. 簇内按累计有效活跃时长 >=5 分钟切分，空档左侧残尾（<5 分钟）并入上一行，空档右侧短开头自动并入下一行；
    /// 4. 前后均隔 >=5 分钟空档且总活跃 <5 分钟的零星使用独占一行（无论是否启用站点拆分，全天严格 <= 288 行）。
    /// </summary>
    public static IReadOnlyList<DetailFlowGroup> Build(
        IReadOnlyList<UsageSession> sessions,
        long minRowActiveMs = MinRowActiveMs,
        long gapSplitMs = GapSplitMs,
        bool splitBrowserSites = false)
    {
        var slices = new List<ActivityRecord>();
        foreach (var session in sessions)
        {
            foreach (var slice in session.Slices)
            {
                if (slice.DurationMs <= 0) continue;
                if (TimelineAggregator.IsSystemShellProcess(slice.ProcessName, slice.WindowTitle)) continue;
                slices.Add(slice);
            }
        }
        if (slices.Count == 0) return [];

        slices.Sort(static (a, b) =>
        {
            int cmp = a.StartMs.CompareTo(b.StartMs);
            return cmp != 0 ? cmp : a.Id.CompareTo(b.Id);
        });

        long minActive = Math.Max(1, minRowActiveMs);
        long gapThreshold = Math.Max(1, gapSplitMs);

        var clusters = new List<List<ActivityRecord>>();
        long clusterEnd = slices[0].EndMs;
        var currentCluster = new List<ActivityRecord> { slices[0] };
        for (int i = 1; i < slices.Count; i++)
        {
            var slice = slices[i];
            if (slice.StartMs - clusterEnd >= gapThreshold)
            {
                clusters.Add(currentCluster);
                currentCluster = [slice];
                clusterEnd = slice.EndMs;
            }
            else
            {
                currentCluster.Add(slice);
                clusterEnd = Math.Max(clusterEnd, slice.EndMs);
            }
        }
        clusters.Add(currentCluster);

        var result = new List<DetailFlowGroup>();
        foreach (var cluster in clusters)
        {
            var blocks = new List<(long StartMs, long EndMs, long ActiveMs, string ProcessName, string SiteKey, List<ActivityRecord> Slices)>();
            foreach (var slice in cluster)
            {
                string proc = ActivityRecord.NormalizeProcessName(slice.ProcessName);
                string siteKey = splitBrowserSites && BrowserWindowNormalizer.IsBrowserProcess(proc)
                    ? BrowserWindowNormalizer.NormalizeSiteOrWindow(proc, slice.WindowTitle)
                    : "";
                if (blocks.Count > 0 && blocks[^1].ProcessName == proc &&
                    string.Equals(blocks[^1].SiteKey, siteKey, StringComparison.OrdinalIgnoreCase))
                {
                    var last = blocks[^1];
                    last.Slices.Add(slice);
                    blocks[^1] = (last.StartMs, Math.Max(last.EndMs, slice.EndMs), last.ActiveMs + slice.DurationMs, proc, last.SiteKey, last.Slices);
                }
                else
                {
                    blocks.Add((slice.StartMs, slice.EndMs, slice.DurationMs, proc, siteKey, [slice]));
                }
            }

            var clusterGroups = new List<(long StartMs, long EndMs, long ActiveMs, List<ActivityRecord> Slices)>();
            var pendingSlices = new List<ActivityRecord>();
            long rowStart = 0;
            long rowEnd = 0;
            long rowActive = 0;

            void PushRow()
            {
                if (pendingSlices.Count == 0) return;
                clusterGroups.Add((rowStart, rowEnd, rowActive, new List<ActivityRecord>(pendingSlices)));
                pendingSlices.Clear();
                rowActive = 0;
            }

            foreach (var block in blocks)
            {
                if (pendingSlices.Count > 0 && rowActive >= minActive)
                {
                    PushRow();
                }

                if (pendingSlices.Count == 0)
                {
                    rowStart = block.StartMs;
                    rowEnd = block.EndMs;
                }
                else
                {
                    rowEnd = Math.Max(rowEnd, block.EndMs);
                }

                pendingSlices.AddRange(block.Slices);
                rowActive += block.ActiveMs;
            }

            if (pendingSlices.Count > 0)
            {
                if (clusterGroups.Count > 0 && rowActive < minActive)
                {
                    // 空档左侧的短残尾直接并入上一行。
                    var prev = clusterGroups[^1];
                    prev.Slices.AddRange(pendingSlices);
                    clusterGroups[^1] = (prev.StartMs, Math.Max(prev.EndMs, rowEnd), prev.ActiveMs + rowActive, prev.Slices);
                }
                else
                {
                    PushRow();
                }
            }

            foreach (var g in clusterGroups)
            {
                result.Add(new DetailFlowGroup(g.StartMs, g.EndMs, g.ActiveMs, g.Slices.ToArray()));
            }
        }

        return result;
    }
}
