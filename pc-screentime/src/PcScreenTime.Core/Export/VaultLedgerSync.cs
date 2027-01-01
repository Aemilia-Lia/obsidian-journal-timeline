using System.Globalization;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Unicode;
using PcScreenTime.Core.Config;
using PcScreenTime.Core.Engine;
using PcScreenTime.Core.Models;
using PcScreenTime.Core.Storage;

namespace PcScreenTime.Core.Export;

public enum VaultStatus { Unbound, RebindRequired, Ready }
public enum LedgerResult { Unbound, RebindRequired, Empty, Written }

public static partial class VaultLedgerSync
{
    private const string Folder = "屏幕时间";
    private static readonly HashSet<string> Protected = new(StringComparer.OrdinalIgnoreCase)
        { "日记", "自由笔记", "Notes", "可能箱", Folder };

    private static readonly JsonSerializerOptions Json = new()
    {
        WriteIndented = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        NewLine = "\n",
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = JavaScriptEncoder.Create(UnicodeRanges.All)
    };

    private static bool IsProtected(string name) =>
        Protected.Contains(name) || (name.Length is 2 or 4 && name.All(char.IsAsciiDigit));

    // 配置可能来自旧版。根、祖先和输出子目录均不能借目录联接改写实际落点。
    public static VaultStatus ValidateRoot(string? root)
    {
        if (string.IsNullOrWhiteSpace(root)) return VaultStatus.Unbound;
        try
        {
            if (!Path.IsPathFullyQualified(root) || Path.GetFullPath(root).StartsWith(@"\\", StringComparison.Ordinal))
                return VaultStatus.RebindRequired;
            var vault = new DirectoryInfo(root);
            for (var dir = vault; dir != null; dir = dir.Parent)
            {
                if (IsProtected(dir.Name.TrimEnd(' ', '.')) || !dir.Exists || dir.LinkTarget != null)
                    return VaultStatus.RebindRequired;
            }
            bool Marker(string name) => new DirectoryInfo(Path.Combine(vault.FullName, name))
                is { Exists: true, LinkTarget: null };
            var output = Path.Combine(vault.FullName, Folder);
            if ((!Marker(".obsidian") && !Marker(".obsidian-mobile")) ||
                File.Exists(output) || new DirectoryInfo(output).LinkTarget != null)
                return VaultStatus.RebindRequired;
            return VaultStatus.Ready;
        }
        catch (Exception e) when (e is ArgumentException or IOException or NotSupportedException or UnauthorizedAccessException)
        {
            return VaultStatus.RebindRequired;
        }
    }

    // 顶栏与写盘共用同一次路径判定。只读取目标文件的更新时间，不扫描仓库。
    public static VaultStatus Inspect(string root, DateOnly date, out DateTime? lastWrite)
    {
        lastWrite = null;
        var status = ResolveTarget(root, date, out var target);
        if (status == VaultStatus.Ready && new FileInfo(target) is { Exists: true } file)
            lastWrite = file.LastWriteTime;
        return status;
    }

    private static VaultStatus ResolveTarget(string root, DateOnly date, out string target)
    {
        target = "";
        var status = ValidateRoot(root);
        if (status != VaultStatus.Ready) return status;
        var key = date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var directory = Path.Combine(Path.GetFullPath(root), Folder, key[..7]);
        target = Path.Combine(directory, key + ".pc.json");
        try
        {
            if (File.Exists(directory) || new DirectoryInfo(directory).LinkTarget != null ||
                Directory.Exists(target) || new FileInfo(target).LinkTarget != null)
                return VaultStatus.RebindRequired;
            return VaultStatus.Ready;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            return VaultStatus.RebindRequired;
        }
    }

    public static LedgerResult SyncDay(ScreenTimeDatabase database, string root, DateOnly date) =>
        SyncDay(database, root, date, null);

    public static LedgerResult SyncBoundDay(ScreenTimeDatabase database, string root, DateOnly date,
        CancellationToken cancellation = default) => SyncDay(database, root, date, cancellation);

    private static LedgerResult SyncDay(ScreenTimeDatabase database, string root, DateOnly date,
        CancellationToken? binding)
    {
        bool BindingChanged() => binding is { } token && (token.IsCancellationRequested ||
            !string.Equals(SettingsStore.Load().DiaryVaultPath, root, StringComparison.OrdinalIgnoreCase));

        if (BindingChanged()) return LedgerResult.Unbound;
        var status = ResolveTarget(root, date, out var target);
        if (status == VaultStatus.Unbound) return LedgerResult.Unbound;
        if (status != VaultStatus.Ready) return LedgerResult.RebindRequired;
        var directory = Path.GetDirectoryName(target)!;

        // 手动刷新和采集器共用同一临界区，避免较旧的快照后写覆盖新尾段。
        using var mutex = new Mutex(false, @"Global\PcScreenTime.Ledger." + AppPaths.PathKey(target));
        try { if (!mutex.WaitOne(2000)) throw new IOException("底账正在写入，请稍后重试。"); }
        catch (AbandonedMutexException) { /* 已取得互斥体。 */ }
        try
        {
            if (BindingChanged()) return LedgerResult.Unbound;
            var zone = TimeZoneInfo.Local;
            var raw = database.QuerySlicesInRange(TimelineAggregator.DayStart(date, zone),
                TimelineAggregator.DayStart(date.AddDays(1), zone));
            if (raw.Count == 0) return LedgerResult.Empty;
            // 固定底账过滤规则，不随查看器临时开关改变。
            var day = TimelineAggregator.BuildDayTimeline(date, raw, database.GetAllAppMetadata(),
                new QueryFilter(MinSliceDurationMs: 3000, HideSystemShell: true), zone);
            if (day.Slices.Count == 0) return LedgerResult.Empty;
            var json = Serialize(day, SharedVaultConfig.Load(root));
            LedgerResult Commit()
            {
                if (binding?.IsCancellationRequested == true) return LedgerResult.Unbound;
                if (ResolveTarget(root, date, out _) != VaultStatus.Ready)
                    return LedgerResult.RebindRequired;

                Directory.CreateDirectory(directory);
                var temp = Path.Combine(directory, Path.GetRandomFileName());
                try
                {
                    File.WriteAllText(temp, json + "\n");
                    if (binding?.IsCancellationRequested == true) return LedgerResult.Unbound;
                    if (File.Exists(target)) File.Replace(temp, target, null);
                    else File.Move(temp, target);
                    return LedgerResult.Written;
                }
                finally { File.Delete(temp); }
            }

            return binding.HasValue
                ? SettingsStore.WithCurrentVault(root, Commit, LedgerResult.Unbound)
                : Commit();
        }
        finally { mutex.ReleaseMutex(); }
    }

    // NormalizeSiteOrWindow 也会返回任意窗口标题或尾段，只放行其明确识别的标准站名。
    private static readonly HashSet<string> PublicSites = new(StringComparer.Ordinal)
    {
        "哔哩哔哩", "YouTube", "知乎", "GitHub", "小红书", "百度", "Google", "Bing",
        "微博", "豆瓣", "ChatGPT", "Gemini", "Claude", "Notion", "Wikipedia", "X", "Reddit",
        "淘宝", "京东", "抖音", "Stack Overflow", "CSDN", "掘金", "微信公众平台"
    };

    private sealed record Segment(int StartSecOfDay, int EndSecOfDay, int DurationSec,
        string Id, string Name, string Title, string? Site, string? BoundItem, string? Category)
    {
        public string Start => Clock(StartSecOfDay);
        public string End => Clock(EndSecOfDay);
        private static string Clock(int second) =>
            FormattableString.Invariant($"{second / 3600:00}:{second / 60 % 60:00}");
    }

    private static string Serialize(DayTimeline day, SharedVaultConfig config)
    {
        int Second(long ms) => ms == day.DayEndMs ? 86400 :
            (int)DateTimeOffset.FromUnixTimeMilliseconds(ms).LocalDateTime.TimeOfDay.TotalSeconds;
        var names = day.AppRankings.ToDictionary(a => a.ProcessName,
            a => string.IsNullOrWhiteSpace(a.DisplayName) ? a.ProcessName : a.DisplayName);
        var timeline = new List<Segment>();
        var titles = new Dictionary<(string Id, string Title), int>();
        long previousEnd = -1;
        string? previousTopic = null;
        foreach (var slice in day.Slices)
        {
            var id = slice.ProcessName;
            var topic = BrowserWindowNormalizer.NormalizeSiteOrWindow(id, slice.WindowTitle);
            var isBrowser = BrowserWindowNormalizer.IsBrowserProcess(id);
            var title = isBrowser ? topic : TimelineAggregator.NormalizeTitle(slice.WindowTitle).Trim();
            var site = isBrowser && PublicSites.Contains(topic) ? topic : null;
            var rule = config.Match(id, slice.WindowTitle);
            var category = rule == null ? null : config.CategoryFor(rule)?.Name;
            int start = Second(slice.StartMs), end = Second(slice.EndMs);
            int duration = end - start;
            // 夏令时跳变时，活跃秒数仍取实际经过的时间。
            if (Math.Abs(duration - slice.DurationMs / 1000) > 1)
                duration = (int)(slice.DurationMs / 1000);
            titles[(id, title)] = titles.GetValueOrDefault((id, title)) + duration;
            if (timeline.Count > 0 && previousEnd == slice.StartMs && timeline[^1].Id == id &&
                timeline[^1].Site == site && timeline[^1].BoundItem == rule?.ItemName && timeline[^1].Category == category &&
                string.Equals(previousTopic, topic, StringComparison.OrdinalIgnoreCase))
                timeline[^1] = timeline[^1] with { EndSecOfDay = end, DurationSec = timeline[^1].DurationSec + duration };
            else
                timeline.Add(new(start, end, duration, id, names[id], title, site, rule?.ItemName, category));
            previousEnd = slice.EndMs;
            previousTopic = topic;
        }

        var apps = titles.GroupBy(t => t.Key.Id).Select(group =>
        {
            var rule = config.MatchTarget(group.Key);
            return new
            {
                id = group.Key,
                name = names[group.Key],
                boundItem = rule?.ItemName,
                category = rule == null ? null : config.CategoryFor(rule)?.Name,
                durationSec = group.Sum(t => t.Value),
                topTitles = group.OrderByDescending(t => t.Value).ThenBy(t => t.Key.Title, StringComparer.Ordinal)
                    .Take(5).Select(t => new { title = t.Key.Title, durationSec = t.Value })
            };
        }).OrderByDescending(a => a.durationSec).ThenBy(a => a.id, StringComparer.Ordinal).ToArray();

        return JsonSerializer.Serialize(new
        {
            schemaVersion = 1, device = "pc", date = day.DateKey, updatedAt = DateTimeOffset.Now,
            totalActiveSec = apps.Sum(a => a.durationSec), sessionCount = day.SessionCount,
            apps, timeline
        }, Json);
    }
}
