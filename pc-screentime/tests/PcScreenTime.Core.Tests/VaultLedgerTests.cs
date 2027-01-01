using System.Text;
using System.Text.Json;
using PcScreenTime.Collector;
using PcScreenTime.Core.Config;
using PcScreenTime.Core.Engine;
using PcScreenTime.Core.Export;
using PcScreenTime.Core.Models;
using PcScreenTime.Core.Storage;
using PcScreenTime.Viewer.ViewModels;

namespace PcScreenTime.Core.Tests;

[Collection("Data directory")]
public sealed class VaultLedgerTests : IDisposable
{
    private const string Variable = "PCSCREENTIME_DATA_DIR";
    private readonly string? _previous = Environment.GetEnvironmentVariable(Variable);
    private readonly TempDirectory _temp = new();
    private readonly ScreenTimeDatabase _db;
    private static readonly DateOnly Day = new(2026, 12, 31);
    private static readonly AppMetadata Editor = new("editor", "编辑器", "private-path", null, 1);
    private string Vault => Path.Combine(_temp.Root, "仓库");
    private static long Start(DateOnly day) => TimelineAggregator.DayStart(day, TimeZoneInfo.Local);
    private string Target(DateOnly day) => Path.Combine(Vault, "屏幕时间",
        FormattableString.Invariant($"{day:yyyy-MM}"), FormattableString.Invariant($"{day:yyyy-MM-dd}.pc.json"));
    private JsonElement Read(DateOnly day) => JsonSerializer.Deserialize<JsonElement>(File.ReadAllBytes(Target(day)));

    public VaultLedgerTests()
    {
        Environment.SetEnvironmentVariable(Variable, Path.Combine(_temp.Root, "data"));
        _db = new ScreenTimeDatabase();
        Directory.CreateDirectory(Path.Combine(Vault, ".obsidian"));
        SettingsStore.Save(new() { DiaryVaultPath = Vault, IdleTimeoutSeconds = int.MaxValue });
    }

    public void Dispose()
    {
        _db.Dispose();
        Environment.SetEnvironmentVariable(Variable, _previous);
        _temp.Dispose();
    }

    private void Add(long start, long end, string title, string process = " Editor.EXE ") =>
        _db.InsertSlice(new(0, process, "原名", "private-path", title, start, end));

    [Theory]
    [InlineData("日记")]
    [InlineData("2026")]
    [InlineData("07")]
    [InlineData("自由笔记")]
    [InlineData("nOtEs")]
    [InlineData("可能箱")]
    [InlineData("屏幕时间")]
    public void ProtectedRootsAndAncestorsNeverWriteEvenWithMarker(string name)
    {
        var path = Path.Combine(_temp.Root, name);
        Add(Start(Day), Start(Day) + 5000, "标题");
        foreach (var root in new[] { path, Path.Combine(path, "子库") })
        {
            Directory.CreateDirectory(Path.Combine(root, ".obsidian"));
            Assert.Equal(LedgerResult.RebindRequired, VaultLedgerSync.SyncDay(_db, root, Day));
            Assert.False(Directory.Exists(Path.Combine(root, "屏幕时间")));
        }
    }

    [Fact]
    public void MarkerMustBeADirectoryAndIsCheckedAgainOnSync()
    {
        Assert.Equal(VaultStatus.Unbound, VaultLedgerSync.ValidateRoot(""));
        Assert.Equal(VaultStatus.RebindRequired, VaultLedgerSync.ValidateRoot("relative"));
        Assert.Equal(VaultStatus.RebindRequired, VaultLedgerSync.ValidateRoot(_temp.Root));
        File.WriteAllText(Path.Combine(_temp.Root, ".obsidian"), "");
        Assert.Equal(VaultStatus.RebindRequired, VaultLedgerSync.ValidateRoot(_temp.Root));
        Directory.CreateDirectory(Path.Combine(_temp.Root, ".obsidian-mobile"));
        Assert.Equal(VaultStatus.Ready, VaultLedgerSync.ValidateRoot(_temp.Root));
        Assert.Equal(VaultStatus.Ready, VaultLedgerSync.ValidateRoot(Vault));
        Directory.Delete(Path.Combine(Vault, ".obsidian"));
        Assert.Equal(LedgerResult.RebindRequired, VaultLedgerSync.SyncDay(_db, Vault, Day));
    }

    [Fact]
    public void ObstructedMonthPausesSyncAndPreservesTheObstruction()
    {
        var month = Path.GetDirectoryName(Target(Day))!;
        Directory.CreateDirectory(Path.GetDirectoryName(month)!);
        File.WriteAllText(month, "原文件");
        Add(Start(Day), Start(Day) + 3000, "标题");
        Assert.Equal(VaultStatus.RebindRequired, VaultLedgerSync.Inspect(Vault, Day, out _));
        Assert.Equal(LedgerResult.RebindRequired, VaultLedgerSync.SyncDay(_db, Vault, Day));
        Assert.Equal("原文件", File.ReadAllText(month));
    }

    [Fact]
    public void ContractUsesFilteredDayAndExactAdjacencyBeforeSecondRounding()
    {
        var t = Start(Day);
        _db.UpsertAppMetadata(Editor);
        Add(t, t + 3000, "草稿");
        Add(t + 3000, t + 8000, "* 草稿");
        Add(t + 8100, t + 12100, "草稿");
        Add(t + 12100, t + 16100, "正文");
        Add(t + 16100, t + 19099, "闪切", "flash");
        Add(t + 19100, t + 25100, "桌面", "explorer.exe");
        Add(t + 25100, t + 31100, "下载", "explorer.exe");
        Add(t + 500000, t + 510000, "正文");
        Assert.Equal(LedgerResult.Written, VaultLedgerSync.SyncDay(_db, Vault, Day));
        var bytes = File.ReadAllBytes(Target(Day));
        Assert.False(bytes.AsSpan().StartsWith(Encoding.UTF8.Preamble));
        var text = new UTF8Encoding(false, true).GetString(bytes);
        Assert.DoesNotContain('\r', text);
        Assert.EndsWith("\n", text);
        Assert.DoesNotContain("private-path", text);
        Assert.DoesNotContain("闪切", text);
        Assert.DoesNotContain("桌面", text);
        var root = Read(Day);
        Assert.Equal(8, root.EnumerateObject().Count());
        Assert.Equal(1, root.GetProperty("schemaVersion").GetInt32());
        Assert.Equal("pc", root.GetProperty("device").GetString());
        Assert.Equal("2026-12-31", root.GetProperty("date").GetString());
        var updated = root.GetProperty("updatedAt").GetDateTimeOffset();
        Assert.Equal(TimeZoneInfo.Local.GetUtcOffset(updated), updated.Offset);
        Assert.Equal(32, root.GetProperty("totalActiveSec").GetInt32());
        Assert.Equal(2, root.GetProperty("sessionCount").GetInt32());
        var apps = root.GetProperty("apps");
        Assert.Equal(2, apps.GetArrayLength());
        Assert.Equal("editor", apps[0].GetProperty("id").GetString());
        Assert.Equal("编辑器", apps[0].GetProperty("name").GetString());
        Assert.Equal(26, apps[0].GetProperty("durationSec").GetInt32());
        var top = apps[0].GetProperty("topTitles")[0];
        Assert.Equal("正文", top.GetProperty("title").GetString());
        Assert.Equal(14, top.GetProperty("durationSec").GetInt32());
        var lines = root.GetProperty("timeline");
        Assert.Equal(5, lines.GetArrayLength());
        Assert.Equal(8, lines[0].GetProperty("durationSec").GetInt32());
        Assert.Equal(8, lines[1].GetProperty("startSecOfDay").GetInt32());
        Assert.Equal("正文", lines[2].GetProperty("title").GetString());
        Assert.Equal("explorer", lines[3].GetProperty("id").GetString());
        Assert.Equal(500, lines[4].GetProperty("startSecOfDay").GetInt32());
        Assert.Equal("00:08", lines[4].GetProperty("start").GetString());
    }

    [Theory]
    [InlineData("ChatGPT - 私人会话 - Google Chrome", "ChatGPT")]
    [InlineData("如何使用 GitHub - 知乎 - Google Chrome", "知乎")]
    [InlineData("项目 - github", "GitHub")]
    [InlineData("视频 - B站", "哔哩哔哩")]
    [InlineData("搜索 - 必应搜索", "Bing")]
    [InlineData("主页 - Twitter", "X")]
    [InlineData("保密合同.pdf - Google Chrome", null)]
    [InlineData("个人私密记录", null)]
    [InlineData("文档 - 私人项目 - Google Chrome", null)]
    [InlineData("Mac OS X", null)]
    public void BrowserSiteOnlyContainsRecognizedPublicLabels(string title, string? expected)
    {
        var start = Start(Day);
        Add(start, start + 5000, title, "chrome.exe");
        Assert.Equal(LedgerResult.Written, VaultLedgerSync.SyncDay(_db, Vault, Day));
        var segment = Read(Day).GetProperty("timeline")[0];
        if (expected == null) Assert.False(segment.TryGetProperty("site", out _));
        else Assert.Equal(expected, segment.GetProperty("site").GetString());
    }

    [Fact]
    public void BrowserSiteDoesNotCarryOverToUnrecognizedOrNonBrowserWindows()
    {
        var start = Start(Day);
        Add(start, start + 5000, "X", "chrome");
        Add(start + 5000, start + 10000, "x", "chrome");
        Add(start + 10000, start + 15000, "GitHub", "editor");
        Assert.Equal(LedgerResult.Written, VaultLedgerSync.SyncDay(_db, Vault, Day));
        var segments = Read(Day).GetProperty("timeline");
        Assert.Equal(3, segments.GetArrayLength());
        Assert.Equal("X", segments[0].GetProperty("site").GetString());
        Assert.False(segments[1].TryGetProperty("site", out _));
        Assert.False(segments[2].TryGetProperty("site", out _));
    }

    [Fact]
    public void ReplacementKeepsOnlyFiveTopTitlesAndLeavesNoTempFiles()
    {
        var t = Start(Day);
        Add(t, t + 3000, "短");
        VaultLedgerSync.SyncDay(_db, Vault, Day);
        using var old = File.Open(Target(Day), FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        for (int i = 1; i <= 6; i++) Add(t + i * 10000, t + i * 10000 + 3000 + i * 1000, $"标题{i}");
        Assert.Equal(LedgerResult.Written, VaultLedgerSync.SyncDay(_db, Vault, Day));
        Assert.Equal(3, JsonSerializer.Deserialize<JsonElement>(old).GetProperty("totalActiveSec").GetInt32());
        var titles = Read(Day).GetProperty("apps")[0].GetProperty("topTitles");
        Assert.Equal(5, titles.GetArrayLength());
        Assert.Equal("标题6", titles[0].GetProperty("title").GetString());
        Assert.Equal("标题2", titles[4].GetProperty("title").GetString());
        Assert.Single(Directory.GetFiles(Path.GetDirectoryName(Target(Day))!));
    }

    [Fact]
    public void MissingAndNoiseOnlyDaysNeverCreateOrReplaceLedgers()
    {
        Assert.Equal(LedgerResult.Empty, VaultLedgerSync.SyncDay(_db, Vault, Day));
        Assert.False(Directory.Exists(Path.Combine(Vault, "屏幕时间")));
        Directory.CreateDirectory(Path.GetDirectoryName(Target(Day))!);
        File.WriteAllText(Target(Day), "保留");
        Assert.Equal(LedgerResult.Empty, VaultLedgerSync.SyncDay(_db, Vault, Day));
        Add(Start(Day), Start(Day) + 2999, "闪切");
        Add(Start(Day) + 3000, Start(Day) + 20000, "桌面", "explorer");
        Assert.Equal(LedgerResult.Empty, VaultLedgerSync.SyncDay(_db, Vault, Day));
        Assert.Equal("保留", File.ReadAllText(Target(Day)));
    }

    [Fact]
    public void DelayedConfirmationPublishesBothDaysAcrossYearBoundary()
    {
        var writer = new SliceWriter(_db);
        var next = Day.AddDays(1);
        var midnight = Start(next);
        writer.Switch(Editor, "跨夜", midnight - 60000, midnight - 60000);
        writer.Checkpoint(midnight, midnight - 60000);
        Assert.Equal(0, _db.GetSliceCount());
        Assert.False(File.Exists(Target(Day)));
        writer.Switch(null, "", midnight + 60000, midnight + 60000);
        Assert.Equal(2, _db.GetSliceCount());
        var prior = Read(Day).GetProperty("timeline")[0];
        Assert.Equal(86340, prior.GetProperty("startSecOfDay").GetInt32());
        Assert.Equal(86400, prior.GetProperty("endSecOfDay").GetInt32());
        Assert.Equal("24:00", prior.GetProperty("end").GetString());
        var after = Read(next).GetProperty("timeline")[0];
        Assert.Equal("00:00", after.GetProperty("start").GetString());
        Assert.Equal(60, after.GetProperty("durationSec").GetInt32());
    }

    [Fact]
    public void FifteenMinuteRefreshWritesOnlyConfirmedTimeAndIdleCutsTheRest()
    {
        var writer = new SliceWriter(_db);
        long t = Start(Day);
        writer.Switch(Editor, "编辑", t, t);
        writer.Checkpoint(t + 600000, t + 600000);
        Assert.False(File.Exists(Target(Day)));
        writer.Checkpoint(t + 900000, t + 890000);
        Assert.Equal(890, Read(Day).GetProperty("totalActiveSec").GetInt32());
        writer.Finish(t + 1200000, t + 905000);
        writer.FlushLedgers(t + 1200000);
        Assert.Equal(905, Read(Day).GetProperty("totalActiveSec").GetInt32());
    }

    [Fact]
    public void ActualStopCommitsTailBeforeFinalLedgerWithoutStartingWatcher()
    {
        using var context = new CollectorContext(_db);
        long start = DateTimeOffset.Now.AddSeconds(-30).ToUnixTimeMilliseconds();
        context.Writer.Switch(Editor, "退出尾段", start, start);
        Assert.Equal(0, _db.GetSliceCount());
        context.Stop();
        Assert.True(_db.GetSliceCount() > 0);
        var days = _db.GetRecordedDates();
        var total = days.Where(day => File.Exists(Target(day))).Sum(day => Read(day).GetProperty("totalActiveSec").GetInt32());
        Assert.True(total >= 27);
    }

    [Fact]
    public void ViewerRequiresRebindingThenRefreshesOnlySevenCalendarDays()
    {
        var invalid = Path.Combine(Vault, "日记");
        Directory.CreateDirectory(Path.Combine(invalid, ".obsidian"));
        SettingsStore.Save(new() { DiaryVaultPath = invalid, IdleTimeoutSeconds = 42, MinSliceDurationMs = 90000 });
        var today = DateOnly.FromDateTime(DateTime.Today);
        foreach (int ago in new[] { 0, 6, 7 })
        {
            var t = Start(today.AddDays(-ago));
            Add(t, t + 5000, "历史");
        }
        using var vm = new MainViewModel();
        Assert.True(vm.LedgerPanelVisible);
        Assert.Contains("暂停", vm.LedgerStatus);
        Assert.False(vm.CanSync);
        vm.RefreshLedgerCommand.Execute(null);
        Assert.False(Directory.Exists(Path.Combine(invalid, "屏幕时间")));
        vm.BindVault(Vault);
        Assert.True(vm.CanSync);
        Assert.Equal(42, SettingsStore.Load().IdleTimeoutSeconds);
        vm.RefreshLedgerCommand.Execute(null);
        Assert.Contains("已刷新 2 天", vm.LedgerStatus);
        Assert.True(File.Exists(Target(today)));
        Assert.True(File.Exists(Target(today.AddDays(-6))));
        Assert.False(File.Exists(Target(today.AddDays(-1))));
        Assert.False(File.Exists(Target(today.AddDays(-7))));
        vm.LoadAll(true);
        Assert.Contains("今日底账写入时间", vm.LedgerStatus);
        vm.UnbindCommand.Execute(null);
        Assert.Empty(SettingsStore.Load().DiaryVaultPath);
        Assert.True(File.Exists(Target(today)));
    }

    [Fact]
    public async Task StartupAndRefreshSilentlySyncTodayAndYesterdayInBackground()
    {
        var today = DateOnly.FromDateTime(DateTime.Today);
        var yesterday = today.AddDays(-1);
        var twoDaysAgo = today.AddDays(-2);
        Add(Start(today), Start(today) + 10_000, "今日初始");
        Add(Start(yesterday), Start(yesterday) + 8_000, "昨日记录");
        Add(Start(twoDaysAgo), Start(twoDaysAgo) + 6_000, "前天记录");

        using var vm = new MainViewModel();
        await vm.WaitForBackgroundSyncAsync();

        Assert.True(File.Exists(Target(today)));
        Assert.True(File.Exists(Target(yesterday)));
        Assert.False(File.Exists(Target(twoDaysAgo)));
        Assert.Equal(10, Read(today).GetProperty("totalActiveSec").GetInt32());
        Assert.Equal(8, Read(yesterday).GetProperty("totalActiveSec").GetInt32());
        Assert.Contains("今日底账写入时间", vm.LedgerStatus);

        Add(Start(today) + 20_000, Start(today) + 35_000, "今日新增");
        vm.RefreshCommand.Execute(null);
        await vm.WaitForBackgroundSyncAsync();

        Assert.Equal(25, Read(today).GetProperty("totalActiveSec").GetInt32());
        Assert.False(File.Exists(Target(twoDaysAgo)));
    }

    [Fact]
    public async Task UnboundVaultSkipsBackgroundSyncAndRapidDisposeLeavesNoLockedFiles()
    {
        var today = DateOnly.FromDateTime(DateTime.Today);
        Add(Start(today), Start(today) + 10_000, "记录");
        SettingsStore.Save(new() { DiaryVaultPath = "" });

        using (var unbound = new MainViewModel())
        {
            unbound.RefreshCommand.Execute(null);
            await unbound.WaitForBackgroundSyncAsync();
            Assert.False(unbound.CanSync);
            Assert.False(Directory.Exists(Path.Combine(Vault, "屏幕时间")));
        }

        // 有数据时连续刷新并立即 Dispose，不抛异常、不死锁且立即释放独立数据库连接
        using var isolatedDir = new TempDirectory();
        var isolatedDb = Path.Combine(isolatedDir.Root, "isolated.db");
        using (var seed = new ScreenTimeDatabase(isolatedDb))
            seed.InsertSlice(new(0, "editor", "编辑器", "", "快速关闭", Start(today), Start(today) + 10_000));
        SettingsStore.Save(new() { DiaryVaultPath = Vault });

        var vm = new MainViewModel(isolatedDb);
        vm.RefreshCommand.Execute(null);
        vm.RefreshCommand.Execute(null);
        vm.Dispose();

        // 验证数据库文件句柄已全部释放，可直接删除
        File.Delete(isolatedDb);
        Assert.False(File.Exists(isolatedDb));
    }

    [Fact]
    public async Task BackgroundTwoDaySyncNeverOverwritesManualSevenDayStatus()
    {
        var today = DateOnly.FromDateTime(DateTime.Today);
        var yesterday = today.AddDays(-1);
        var sixDaysAgo = today.AddDays(-6);
        Add(Start(today), Start(today) + 10_000, "今天");
        Add(Start(yesterday), Start(yesterday) + 10_000, "昨天");
        Add(Start(sixDaysAgo), Start(sixDaysAgo) + 10_000, "六天前");

        using var vm = new MainViewModel();
        // 立刻触发手动刷新近 7 天，验证慢结束的 2 天静默同步绝不覆盖近 7 天文案
        vm.RefreshLedgerCommand.Execute(null);
        await vm.WaitForBackgroundSyncAsync();

        Assert.Contains("近 7 天已刷新 3 天", vm.LedgerStatus);
        Assert.True(File.Exists(Target(today)));
        Assert.True(File.Exists(Target(yesterday)));
        Assert.True(File.Exists(Target(sixDaysAgo)));
    }

    [Fact]
    public async Task UnbindWhileWaitingForLedgerMutexCancelsBothDays()
    {
        var today = DateOnly.FromDateTime(DateTime.Today);
        foreach (var day in new[] { today, today.AddDays(-1) })
            Add(Start(day), Start(day) + 10_000, "记录");
        var key = System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(Target(today).ToUpperInvariant()));
        using var mutex = new Mutex(true, @"Global\PcScreenTime.Ledger." + Convert.ToHexString(key.AsSpan(0, 16)));
        using var vm = new MainViewModel();
        try
        {
            Thread.Sleep(150);
            Assert.False(vm.WaitForBackgroundSyncAsync().IsCompleted);
            vm.BindVault("");
        }
        finally { mutex.ReleaseMutex(); }
        await vm.WaitForBackgroundSyncAsync();
        Assert.False(File.Exists(Target(today)));
        Assert.False(File.Exists(Target(today.AddDays(-1))));
        Assert.Equal(LedgerResult.Unbound, VaultLedgerSync.SyncBoundDay(_db, Vault, today));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    public async Task DayFailureDoesNotBlockOtherDayAndRemainsUntilRetry(int ago)
    {
        var today = DateOnly.FromDateTime(DateTime.Today);
        var blocked = today.AddDays(-ago);
        var other = today.AddDays(ago - 1);
        foreach (var day in new[] { blocked, other })
            Add(Start(day), Start(day) + 10_000, "记录");
        Directory.CreateDirectory(Path.GetDirectoryName(Target(blocked))!);
        using var held = File.Open(Target(blocked), FileMode.CreateNew, FileAccess.Write, FileShare.None);
        using var vm = new MainViewModel();
        await vm.WaitForBackgroundSyncAsync();
        Assert.True(File.Exists(Target(other)));
        Assert.False(vm.CanSync);
        Assert.True(vm.CanRefreshLedger);
        Assert.Contains($"{blocked:yyyy-MM-dd}", vm.LedgerStatus);
        vm.ToggleLedgerCommand.Execute(null);
        vm.ToggleLedgerCommand.Execute(null);
        Assert.Contains($"{blocked:yyyy-MM-dd}", vm.LedgerStatus);
        held.Dispose();
        vm.RefreshLedgerCommand.Execute(null);
        Assert.True(vm.CanSync);
        Assert.Equal(10, Read(blocked).GetProperty("totalActiveSec").GetInt32());
    }
}
