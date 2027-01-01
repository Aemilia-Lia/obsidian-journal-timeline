using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using PcScreenTime.Core.Config;
using PcScreenTime.Core.Engine;
using PcScreenTime.Core.Export;
using PcScreenTime.Core.Models;
using PcScreenTime.Core.Storage;
using PcScreenTime.Viewer;
using PcScreenTime.Viewer.Controls;
using PcScreenTime.Viewer.Models;
using PcScreenTime.Viewer.Services;
using PcScreenTime.Viewer.ViewModels;

namespace PcScreenTime.Core.Tests;

[Collection("Data directory")]
public sealed class SiteBindingTests : IDisposable
{
    private const string Variable = "PCSCREENTIME_DATA_DIR";
    private readonly string? _old = Environment.GetEnvironmentVariable(Variable);
    private readonly TempDirectory _temp = new();
    private string Root => Path.Combine(_temp.Root, "Vault");
    private string Shared => Path.Combine(Root, "屏幕时间");
    private string FileName => Path.Combine(Shared, "item-bindings.pc.json");
    private const string Dict = """
        {"schemaVersion":1,"categories":[{"id":"core","name":"专注","color":"#20B287","keywords":["学习","编程","编辑器"]}]}
        """;

    public SiteBindingTests()
    {
        Environment.SetEnvironmentVariable(Variable, Path.Combine(_temp.Root, "data"));
        Directory.CreateDirectory(Path.Combine(Root, ".obsidian"));
        Directory.CreateDirectory(Shared);
    }

    public void Dispose()
    {
        Environment.SetEnvironmentVariable(Variable, _old);
        _temp.Dispose();
    }

    [Theory]
    [InlineData("(3) 视频_哔哩哔哩_bilibili - Personal - Microsoft\u200B Edge", "哔哩哔哩")]
    [InlineData("（12）● [5] * 直播 - bilibili - Google Chrome", "哔哩哔哩")]
    [InlineData("如何使用 GitHub - 知乎 — Mozilla Firefox", "知乎")]
    [InlineData("视频 - YouTube - Brave", "YouTube")]
    [InlineData("GitHub - owner/repo - Arc", "GitHub")]
    [InlineData("小猫_百度搜索 - Opera", "百度")]
    [InlineData("ChatGPT - 我的提问 - Vivaldi", "ChatGPT")]
    [InlineData("搜索 - Google Search", "Google")]
    [InlineData("标题 / X", "X")]
    [InlineData("文章 - 维基百科，自由的百科全书", "Wikipedia")]
    [InlineData("文章 | 稀土掘金", "掘金")]
    [InlineData("文章 | 研究笔记 - Microsoft Edge", "研究笔记")]
    [InlineData("[9] ● 研究记录 - Google Chrome", "研究记录")]
    [InlineData("(2) 教程_哔哩哔哩_bilibili 和另外 5 个页面 - 个人 - Microsoft\u200B Edge", "哔哩哔哩")]
    [InlineData("Home / X and 3 more pages - Work - Microsoft Edge", "X")]
    [InlineData("Posts - X and 1 more page - Microsoft\u200B Edge", "X")]
    [InlineData("研究笔记 和另外 12 个页面 - Microsoft Edge", "研究笔记")]
    [InlineData("Feed | X", "X")]
    [InlineData("X", "X")]
    [InlineData("Final Fantasy X - Google Chrome", "Final Fantasy X")]
    [InlineData("Mac OS X - Microsoft Edge", "Mac OS X")]
    [InlineData("iPhone X - Brave", "iPhone X")]
    [InlineData("Math: f(x) = x - Google Chrome", "Math: f(x) = x")]
    [InlineData("Project - x - Google Chrome", "Project - x")]
    public void BrowserTitles(string title, string expected)
    {
        Assert.Equal(expected, BrowserWindowNormalizer.NormalizeSiteOrWindow(" Chrome.EXE ", title));
    }

    [Fact]
    public void ProcessAndSiteSets()
    {
        foreach (var process in "chrome msedge edge firefox brave arc opera vivaldi 360chrome 360se qqbrowser quark waterfox librewolf floorp zen".Split())
            Assert.True(BrowserWindowNormalizer.IsBrowserProcess(process.ToUpperInvariant() + ".exe"));
        Assert.False(BrowserWindowNormalizer.IsBrowserProcess("chrome-helper"));
        foreach (var site in "哔哩哔哩|YouTube|知乎|GitHub|小红书|百度|Google|Bing|微博|豆瓣|ChatGPT|Gemini|Claude|Notion|Wikipedia|X|Reddit|淘宝|京东|抖音|Stack Overflow|CSDN|掘金|微信公众平台".Split('|'))
            Assert.Equal(site, BrowserWindowNormalizer.NormalizeSiteOrWindow("msedge", "主题 - " + site.ToUpperInvariant()));
        Assert.Equal("视频 - YouTube", BrowserWindowNormalizer.NormalizeSiteOrWindow("code", "* 视频 - YouTube"));
    }

    [Fact]
    public void FiftyVideosOneSiteRawDetailsAndSeparateNextSite()
    {
        var day = DateOnly.FromDateTime(DateTime.Today);
        long start = TimelineAggregator.DayStart(day, TimeZoneInfo.Local);
        using var db = new ScreenTimeDatabase();
        for (int i = 0; i < 50; i++)
            db.InsertSlice(new(0, "chrome.exe", "Chrome", "", $"{i}_哔哩哔哩_bilibili - Google Chrome",
                start + i * 10000, start + (i + 1) * 10000));
        db.InsertSlice(new(0, "chrome.exe", "Chrome", "", "电影 - YouTube",
            start + 500_000, start + 800_000));
        File.WriteAllText(Path.Combine(Shared, "categories-dict.json"), Dict);
        SettingsStore.Save(new() { DiaryVaultPath = Root });
        using var vm = new MainViewModel();
        vm.SaveRules([new("site", "chrome", "哔哩哔哩", "学习：课程")]);
        Assert.Equal(2, vm.DetailFlowGroups.Count);
        Assert.Equal(50, vm.DetailFlowGroups[1].Slices.Count);
        Assert.Equal("49_哔哩哔哩_bilibili - Google Chrome", vm.DetailFlowGroups[1].Slices[^1].WindowTitle);
        Assert.Equal("学习：课程", vm.DetailFlowGroups[1].Target!.Item);
        Assert.Equal("#FF20B287", vm.DetailFlowGroups[1].AccentBrush.ToString());
        Assert.Equal("#FF94A3B8", vm.DetailFlowGroups[0].AccentBrush.ToString());
        Assert.Equal(2, Assert.Single(vm.AppRankings).TitleBreakdown.Count);
        Assert.Null(vm.AppRankings[0].Target.Site);
        Assert.Null(vm.AppRankings[0].Target.Item);
        Assert.Equal("哔哩哔哩", vm.AppRankings[0].TitleBreakdown[0].Target.Site);
        Assert.Equal("学习：课程", vm.AppRankings[0].TitleBreakdown[0].Target.Item);
        Assert.Equal(500000, vm.CurrentDayTimeline!.AppRankings[0].TitleBreakdown[0].TotalDurationMs);
        vm.IsDayView = false;
        Assert.Equal(1, vm.SelectedTabIndex);
        Assert.Equal(2, Assert.Single(vm.AppRankings).TitleBreakdown.Count);
        vm.IsDayView = true;
        Assert.Equal(0, vm.SelectedTabIndex);
    }

    [Fact]
    public void SharedWriteRereadsOtherDevicePreservesUnknownFieldsAndReplacesAtomically()
    {
        const string original = """
            {"schemaVersion":1,"pcRules":[{"matchType":"app","processName":"editor","pattern":"","itemName":"写作","extra":42}],"mobileRules":[{"name":"旧"}],"future":{"ok":true}}
            """;
        File.WriteAllText(FileName, original);
        var config = SharedVaultConfig.Load(Root);
        var stale = SharedVaultConfig.Load(Root);
        File.WriteAllText(FileName, original.Replace("旧", "新"));
        using var reader = File.Open(FileName, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        config.SaveRules([config.Rules.Single() with { ItemName = "编辑" }]);
        Assert.Equal("写作", JsonNode.Parse(reader)!["pcRules"]![0]!["itemName"]!.GetValue<string>());
        var bytes = File.ReadAllBytes(FileName);
        Assert.False(bytes.AsSpan().StartsWith(Encoding.UTF8.Preamble));
        Assert.DoesNotContain((byte)13, bytes);
        JsonNode data = JsonNode.Parse(bytes)!;
        Assert.Equal("新", data["mobileRules"]![0]!["name"]!.GetValue<string>());
        Assert.Equal(42, data["pcRules"]![0]!["extra"]!.GetValue<int>());
        Assert.True(data["future"]!["ok"]!.GetValue<bool>());
        Assert.Equal("编辑", data["pcRules"]![0]!["itemName"]!.GetValue<string>());
        Assert.Single(Directory.GetFiles(Shared));
        Assert.Throws<IOException>(() => stale.SaveRules([]));
        Assert.Equal(bytes, File.ReadAllBytes(FileName));
        Assert.True(File.Exists(Path.Combine(AppPaths.VaultCacheDirectory(Root), "item-bindings-local.json")));
    }

    [Fact]
    public void MalformedSharedFileAndProtectedPathCannotBeReplaced()
    {
        File.WriteAllText(FileName, "{");
        var config = SharedVaultConfig.Load(Root);
        Assert.ThrowsAny<JsonException>(() => config.SaveRules([]));
        Assert.Equal("{", File.ReadAllText(FileName));
        var path = Path.Combine(Root, "日记");
        Directory.CreateDirectory(Path.Combine(path, ".obsidian"));
        SharedVaultConfig.Load(path).SaveRules([new("app", "editor", "", "写作")]);
        Assert.False(Directory.Exists(Path.Combine(path, "屏幕时间")));
    }

    [Fact]
    public void OfflineCacheAndPluginFallbackAreScopedToTheSameVault()
    {
        var plugin = Directory.CreateDirectory(Path.Combine(Root, ".obsidian", "plugins", "obsidian-journal-timeline"));
        var file = Path.Combine(plugin.FullName, "data.json");
        File.WriteAllText(file, Dict.Replace("学习", "插件关键词"));
        Assert.Equal("专注", SharedVaultConfig.Load(Root).FindCategory("插件关键词")?.CategoryName);
        File.WriteAllText(Path.Combine(Shared, "categories-dict.json"), Dict);
        var config = SharedVaultConfig.Load(Root);
        Assert.Null(config.FindCategory("插件关键词"));
        Assert.Equal(("core", "专注", "#20B287"), config.FindCategory("学习:课程")!.Value);
        Assert.Null(config.FindCategory("自学习惯"));
        config.SaveRules([new("app", "Code.EXE", "", "编程")]);
        Directory.Move(Root, Root + "-offline");
        var offline = SharedVaultConfig.Load(Root);
        Assert.Equal("专注", offline.FindCategory("学习：课程")?.CategoryName);
        Assert.Equal("编程", offline.Match("code", "")?.ItemName);
        offline.SaveRules([new("app", "editor", "", "学习")]);
        Assert.Equal("学习", SharedVaultConfig.Load(Root).Match("editor", "")?.ItemName);
        Assert.Empty(SharedVaultConfig.Load("").Rules);
        Directory.Move(Root + "-offline", Root);
        var back = SharedVaultConfig.Load(Root);
        Assert.True(back.HasPendingChanges);
        back.SaveRules(back.Rules);
        Assert.Equal("学习", SharedVaultConfig.Load(Root).Match("editor", "")?.ItemName);
        Assert.Equal(Dict.Replace("学习", "插件关键词"), File.ReadAllText(file));
    }

    [Fact]
    public void PriorityAndLedgerKeepDistinctBindingsWithinOneSite()
    {
        File.WriteAllText(Path.Combine(Shared, "categories-dict.json"), Dict);
        var config = SharedVaultConfig.Load(Root);
        config.SaveRules([new("app", "chrome", "", "浏览"), new("site", "Chrome.EXE", "youtube", "学习"),
            new("window", "chrome", "VLOG", "娱乐"), new("app", "code", "", "编程")]);
        Assert.Equal("娱乐", config.Match("chrome", "vLog - YouTube")?.ItemName);
        Assert.Equal("学习", config.Match("CHROME", "A - YouTube")?.ItemName);
        Assert.Equal("浏览", config.Match("chrome", "YouTube 视频")?.ItemName);
        Assert.Null(config.Match("other", "VLOG"));
        var date = new DateOnly(2026, 6, 7);
        var start = TimelineAggregator.DayStart(date, TimeZoneInfo.Local);
        using var db = new ScreenTimeDatabase();
        string[] titles = ["A - YouTube", "B - YouTube", "vlog - YouTube", "script.cs"];
        for (int i = 0; i < titles.Length; i++)
            db.InsertSlice(new(0, i == 3 ? "code" : "chrome", "应用", "", titles[i], start + i * 5000, start + (i + 1) * 5000));
        Assert.Equal(LedgerResult.Written, VaultLedgerSync.SyncDay(db, Root, date));
        var json = JsonNode.Parse(File.ReadAllText(Path.Combine(Shared, "2026-06", "2026-06-07.pc.json")))!;
        var lines = json["timeline"]!.AsArray();
        Assert.Equal(3, lines.Count);
        Assert.Equal(10, lines[0]!["durationSec"]!.GetValue<int>());
        Assert.Equal("学习", lines[0]!["boundItem"]!.GetValue<string>());
        Assert.Equal("专注", lines[0]!["category"]!.GetValue<string>());
        Assert.Equal("娱乐", lines[1]!["boundItem"]!.GetValue<string>());
        Assert.Equal("浏览", json["apps"]![0]!["boundItem"]!.GetValue<string>());
        Assert.Null(json["apps"]![0]!["category"]);
        Assert.Equal("编程", json["apps"]![1]!["boundItem"]!.GetValue<string>());
        Assert.Equal("专注", json["apps"]![1]!["category"]!.GetValue<string>());
    }

    [Fact]
    public void CategorizationWritesMainTitleBumpsMonotonicVersionRefreshesLedgerAndSupportsUnclassify()
    {
        const string initialDict = """
            {"schemaVersion":1,"updatedAtMs":4000000000000,"categories":[{"id":"core","name":"专注","color":"#20B287","keywords":["学习","Obsidian原词"]},{"id":"play","name":"休闲","color":"#F59E0B","keywords":["游戏"]}]}
            """;
        var dictPath = Path.Combine(Shared, "categories-dict.json");
        File.WriteAllText(dictPath, initialDict);
        var day = DateOnly.FromDateTime(DateTime.Today);
        long start = TimelineAggregator.DayStart(day, TimeZoneInfo.Local);
        using var db = new ScreenTimeDatabase();
        db.InsertSlice(new(0, "chrome.exe", "Chrome", "", "纪录片_哔哩哔哩_bilibili - Google Chrome", start + 10000, start + 25000));
        db.InsertSlice(new(0, "potplayer.exe", "PotPlayer", "", "讲座.mp4", start + 30000, start + 45000));
        SettingsStore.Save(new() { DiaryVaultPath = Root });
        using var vm = new MainViewModel();

        // 1. 绑定带冒号子事项并归入 core：词典精准写入规范化子事项「看视频:纪录片」，版本号严格递增且不影响未归类的主事项「看视频」
        vm.SaveRules(
            [new("site", "chrome", "哔哩哔哩", "看视频：纪录片"), new("app", "potplayer", "", "看视频")],
            new CategoryPatch("看视频：纪录片", "core"));
        var dictBytes = File.ReadAllBytes(dictPath);
        Assert.False(dictBytes.AsSpan().StartsWith(Encoding.UTF8.Preamble));
        Assert.DoesNotContain((byte)13, dictBytes);
        var dictNode = JsonNode.Parse(dictBytes)!;
        long v1 = dictNode["updatedAtMs"]!.GetValue<long>();
        Assert.Equal(4000000000001L, v1);
        var coreWords = dictNode["categories"]![0]!["keywords"]!.Deserialize<string[]>()!;
        Assert.Equal(["学习", "Obsidian原词", "看视频:纪录片"], coreWords);
        Assert.Equal("core", vm.Config.MatchTarget("chrome", "哔哩哔哩")?.CategoryId);
        Assert.Null(vm.Config.MatchTarget("potplayer")?.CategoryId);
        var ledgerPath = Path.Combine(Shared, day.ToString("yyyy-MM"), $"{day:yyyy-MM-dd}.pc.json");
        var ledger1 = JsonNode.Parse(File.ReadAllText(ledgerPath))!;
        Assert.Equal("看视频：纪录片", ledger1["timeline"]![0]!["boundItem"]!.GetValue<string>());
        Assert.Equal("专注", ledger1["timeline"]![0]!["category"]!.GetValue<string>());

        // 2. 将主事项「看视频」归入 play：主事项进入 play，而「看视频:纪录片」仍独立保留在 core 不被覆盖
        vm.SaveRules(vm.Config.Rules, new CategoryPatch("看视频", "play"));
        var dictNode2 = JsonNode.Parse(File.ReadAllText(dictPath))!;
        Assert.Equal(v1 + 1, dictNode2["updatedAtMs"]!.GetValue<long>());
        Assert.Contains("看视频:纪录片", dictNode2["categories"]![0]!["keywords"]!.Deserialize<string[]>()!);
        Assert.Contains("看视频", dictNode2["categories"]![1]!["keywords"]!.Deserialize<string[]>()!);
        Assert.Equal("core", vm.Config.MatchTarget("chrome", "哔哩哔哩")?.CategoryId);
        Assert.Equal("play", vm.Config.MatchTarget("potplayer")?.CategoryId);
        var ledger2 = JsonNode.Parse(File.ReadAllText(ledgerPath))!;
        Assert.Equal("专注", ledger2["timeline"]![0]!["category"]!.GetValue<string>());
        Assert.Equal("休闲", ledger2["apps"]!.AsArray().Single(a => a!["id"]!.GetValue<string>() == "potplayer")!["category"]!.GetValue<string>());

        // 3. 将子事项「看视频:纪录片」清除独立分类并把主事项「看视频」改回未归类：词典全部移除，底账省略 category
        vm.SaveRules(vm.Config.Rules, new CategoryPatch("看视频:纪录片", null));
        vm.SaveRules(vm.Config.Rules, new CategoryPatch("看视频", null));
        var dictNode3 = JsonNode.Parse(File.ReadAllText(dictPath))!;
        Assert.Equal(v1 + 3, dictNode3["updatedAtMs"]!.GetValue<long>());
        Assert.DoesNotContain("看视频:纪录片", dictNode3["categories"]![0]!["keywords"]!.Deserialize<string[]>()!);
        Assert.DoesNotContain("看视频", dictNode3["categories"]![1]!["keywords"]!.Deserialize<string[]>()!);
        Assert.All(vm.Config.Rules, r => Assert.Null(r.CategoryId));
        Assert.All(vm.RuleRows, row => Assert.Equal("未归类", row.CategoryName));
        var ledger3 = JsonNode.Parse(File.ReadAllText(ledgerPath))!;
        Assert.Null(ledger3["timeline"]![0]!["category"]);
    }

    [Fact]
    public void OfflineCategoryPatchPreviewsLocallyAndMergesWithConcurrentObsidianEdits()
    {
        var dictPath = Path.Combine(Shared, "categories-dict.json");
        File.WriteAllText(dictPath, Dict);
        var online = SharedVaultConfig.Load(Root);
        Assert.Equal("专注", online.FindCategory("学习")?.CategoryName);

        Directory.Move(Root, Root + "-offline");
        var offline = SharedVaultConfig.Load(Root);
        offline.SaveRules([new("app", "obsidian", "", "记笔记")], new CategoryPatch("记笔记", "core"));
        Assert.True(offline.HasPendingChanges);
        Assert.Equal("专注", offline.FindCategory("记笔记")?.CategoryName);

        // 离线期间模拟 Obsidian 并发新增了另一条词条并推进了 updatedAtMs
        File.WriteAllText(
            Path.Combine(Root + "-offline", "屏幕时间", "categories-dict.json"),
            """{"schemaVersion":1,"updatedAtMs":100,"categories":[{"id":"core","name":"专注","color":"#20B287","keywords":["学习","编程","编辑器","Obsidian并发新增"]}]}""");
        Directory.Move(Root + "-offline", Root);

        var reconnected = SharedVaultConfig.Load(Root);
        Assert.True(reconnected.HasPendingChanges);
        Assert.Equal("专注", reconnected.FindCategory("记笔记")?.CategoryName);
        Assert.Equal("专注", reconnected.FindCategory("Obsidian并发新增")?.CategoryName);

        reconnected.SaveRules(reconnected.Rules);
        Assert.False(reconnected.HasPendingChanges);
        var synced = JsonNode.Parse(File.ReadAllText(dictPath))!;
        Assert.True(synced["updatedAtMs"]!.GetValue<long>() > 100);
        var words = synced["categories"]![0]!["keywords"]!.Deserialize<string[]>()!;
        Assert.Contains("Obsidian并发新增", words);
        Assert.Contains("记笔记", words);
    }

    [Fact]
    public void MalformedDictionaryIsNeverOverwrittenWhenCategorizing()
    {
        var dictPath = Path.Combine(Shared, "categories-dict.json");
        foreach (var bad in new[]
        {
            "{",
            """{"schemaVersion":2,"categories":[{"id":"core","name":"专注","color":"#20B287","keywords":[]}]}""",
            """{"schemaVersion":1,"updatedAtMs":"bad","categories":[{"id":"core","name":"专注","color":"#20B287","keywords":[]}]}""",
            """{"schemaVersion":1,"categories":[{"id":"core","name":"专注","color":"not-hex","keywords":[]}]}"""
        })
        {
            File.WriteAllText(dictPath, bad);
            var config = SharedVaultConfig.Load(Root);
            Assert.ThrowsAny<JsonException>(() =>
                config.SaveRules([new("app", "code", "", "写代码")], new CategoryPatch("写代码", "core")));
            Assert.Equal(bad, File.ReadAllText(dictPath));
        }
    }

    [Fact]
    public async Task RedeployParsesInWindowsPowerShellWithoutExecuting()
    {
        const string command = """
            $errors = $null
            $ast = [Management.Automation.Language.Parser]::ParseFile($env:SCRIPT_TO_PARSE,[ref]$null,[ref]$errors)
            if (!$ast -or $errors.Count) { Write-Error ($errors | Out-String); exit 1 }
            """;
        var info = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"))
        {
            CreateNoWindow = true, UseShellExecute = false, RedirectStandardError = true,
            Arguments = "-NoProfile -NonInteractive -EncodedCommand " + Convert.ToBase64String(Encoding.Unicode.GetBytes(command))
        };
        var path = Path.Combine(AppContext.BaseDirectory, "scripts", "redeploy.ps1");
        var bytes = File.ReadAllBytes(path);
        Assert.True(bytes.AsSpan().StartsWith(Encoding.UTF8.Preamble));
        Assert.DoesNotContain((byte)13, bytes);
        info.Environment["SCRIPT_TO_PARSE"] = path;
        using var process = Process.Start(info)!;
        var error = await process.StandardError.ReadToEndAsync();
        await process.WaitForExitAsync();
        Assert.True(process.ExitCode == 0, error);
    }

    [Fact]
    public void OfflineDivergedPendingRulesMergeThreeWayWithoutDeadlock()
    {
        const string initial = """
            {"schemaVersion":1,"pcRules":[
                {"matchType":"app","processName":"code","pattern":"","itemName":"编程"},
                {"matchType":"app","processName":"editor","pattern":"","itemName":"写作"},
                {"matchType":"app","processName":"notes","pattern":"","itemName":"笔记"}
            ],"mobileRules":[{"name":"手机保留"}],"future":{"v":1}}
            """;
        File.WriteAllText(FileName, initial);
        File.WriteAllText(Path.Combine(Shared, "categories-dict.json"), Dict);
        var online = SharedVaultConfig.Load(Root);
        Assert.Equal(3, online.Rules.Count);

        Directory.Move(Root, Root + "-offline");
        var offline = SharedVaultConfig.Load(Root);
        // 离线期间：修改 code、删除 editor、保留 notes 未动、新增 obsidian
        offline.SaveRules([
            offline.Rules.Single(r => r.ProcessName == "code") with { ItemName = "写代码" },
            offline.Rules.Single(r => r.ProcessName == "notes"),
            new("app", "obsidian", "", "记笔记")
        ]);
        Assert.True(offline.HasPendingChanges);

        // 远端并发改了 notes、改了 code、并新增了 chrome/github
        File.WriteAllText(
            Path.Combine(Root + "-offline", "屏幕时间", "item-bindings.pc.json"),
            """
            {"schemaVersion":1,"pcRules":[
                {"matchType":"app","processName":"code","pattern":"","itemName":"远端编程"},
                {"matchType":"app","processName":"editor","pattern":"","itemName":"远端写作"},
                {"matchType":"app","processName":"notes","pattern":"","itemName":"远端改笔记"},
                {"matchType":"site","processName":"chrome","pattern":"GitHub","itemName":"看代码"}
            ],"mobileRules":[{"name":"手机新规则"}],"future":{"v":2}}
            """);
        Directory.Move(Root + "-offline", Root);

        var reconnected = SharedVaultConfig.Load(Root);
        Assert.True(reconnected.HasPendingChanges);
        reconnected.SaveRules(reconnected.Rules);
        Assert.False(reconnected.HasPendingChanges);
        Assert.Equal("已共享", reconnected.BindingStatus);

        var synced = SharedVaultConfig.Load(Root);
        Assert.False(synced.HasPendingChanges);
        Assert.Equal("写代码", synced.MatchTarget("code")?.ItemName);
        Assert.Null(synced.MatchTarget("editor"));
        Assert.Equal("远端改笔记", synced.MatchTarget("notes")?.ItemName);
        Assert.Equal("看代码", synced.MatchTarget("chrome", "GitHub")?.ItemName);
        Assert.Equal("记笔记", synced.MatchTarget("obsidian")?.ItemName);
        var raw = JsonNode.Parse(File.ReadAllText(FileName))!;
        Assert.Equal("手机新规则", raw["mobileRules"]![0]!["name"]!.GetValue<string>());
        Assert.Equal(2, raw["future"]!["v"]!.GetValue<int>());

        // 再次离线分叉后直接清空也能正常和解不死锁
        Directory.Move(Root, Root + "-offline");
        var offline2 = SharedVaultConfig.Load(Root);
        offline2.SaveRules([]);
        File.WriteAllText(
            Path.Combine(Root + "-offline", "屏幕时间", "item-bindings.pc.json"),
            """
            {"schemaVersion":1,"pcRules":[
                {"matchType":"app","processName":"code","pattern":"","itemName":"远端再改"},
                {"matchType":"app","processName":"brandnew","pattern":"","itemName":"远端全新"}
            ],"mobileRules":[]}
            """);
        Directory.Move(Root + "-offline", Root);
        var back2 = SharedVaultConfig.Load(Root);
        Assert.True(back2.HasPendingChanges);
        back2.SaveRules([]);
        Assert.False(back2.HasPendingChanges);
        var finalConfig = SharedVaultConfig.Load(Root);
        Assert.Single(finalConfig.Rules);
        Assert.Equal("brandnew", finalConfig.Rules[0].ProcessName);
    }

    [Fact]
    public void DictionaryCacheLockAndWriteFailureNeverBreakSharedWriteOrLeakTempFiles()
    {
        File.WriteAllText(Path.Combine(Shared, "categories-dict.json"), Dict);
        var cachePath = Path.Combine(AppPaths.VaultCacheDirectory(Root), "categories-cache.json");
        var initial = SharedVaultConfig.Load(Root);
        Assert.True(File.Exists(cachePath));

        // 并发读取词典与缓存不抛错、不遗留临时文件
        Parallel.For(0, 12, _ =>
        {
            var cfg = SharedVaultConfig.Load(Root);
            Assert.Equal("专注", cfg.FindCategory("学习")?.CategoryName);
        });

        // 即使本地缓存文件被外部独占占用，共享词典和绑定写盘依然正常成功
        using (File.Open(cachePath, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            initial.SaveRules([new("app", "code", "", "写代码")], new CategoryPatch("写代码", "core"));
        }
        var reloaded = SharedVaultConfig.Load(Root);
        Assert.Equal("专注", reloaded.FindCategory("写代码")?.CategoryName);
        Assert.Equal("写代码", reloaded.MatchTarget("code")?.ItemName);
        Assert.DoesNotContain(Directory.GetFiles(AppPaths.VaultCacheDirectory(Root)),
            f => Path.GetFileName(f).StartsWith("~RF", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void BindingWriteFailureAfterDictionaryFlushDoesNotReplayStaleCategoryPatch()
    {
        const string initialDict = """
            {"schemaVersion":1,"updatedAtMs":100,"categories":[
                {"id":"core","name":"专注","color":"#20B287","keywords":["学习"]},
                {"id":"play","name":"休闲","color":"#F59E0B","keywords":["游戏"]}
            ]}
            """;
        var dictPath = Path.Combine(Shared, "categories-dict.json");
        File.WriteAllText(dictPath, initialDict);
        File.WriteAllText(FileName, """{"schemaVersion":1,"pcRules":[],"mobileRules":[]}""");
        SharedVaultConfig.Load(Root);

        // 离线修改规则并归入 core
        Directory.Move(Root, Root + "-offline");
        var offline = SharedVaultConfig.Load(Root);
        offline.SaveRules([new("app", "obsidian", "", "记笔记：草稿")], new CategoryPatch("记笔记：草稿", "core"));
        var localJson = JsonNode.Parse(File.ReadAllText(Path.Combine(AppPaths.VaultCacheDirectory(Root), "item-bindings-local.json")))!;
        Assert.Equal("记笔记:草稿", localJson["pendingCategories"]![0]!["item"]!.GetValue<string>());
        Directory.Move(Root + "-offline", Root);

        // 恢复在线后锁住 item-bindings.json（允许只读但拒绝替换），使词典成功落盘而绑定写盘失败
        var reconnected = SharedVaultConfig.Load(Root);
        using (File.Open(FileName, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            Assert.Throws<IOException>(() => reconnected.SaveRules(reconnected.Rules));
        }

        // 词典已落盘且本地 pendingCategories 已被原子清空（仍保留 pending 规则）
        var dictAfterFlush = JsonNode.Parse(File.ReadAllText(dictPath))!;
        Assert.Contains("记笔记:草稿", dictAfterFlush["categories"]![0]!["keywords"]!.Deserialize<string[]>()!);
        long flushedMs = dictAfterFlush["updatedAtMs"]!.GetValue<long>();
        var localAfterFlush = JsonNode.Parse(File.ReadAllText(Path.Combine(AppPaths.VaultCacheDirectory(Root), "item-bindings-local.json")))!;
        Assert.True(localAfterFlush["pending"]!.GetValue<bool>());
        Assert.Empty(localAfterFlush["pendingCategories"]!.AsArray());

        // 模拟 Obsidian 随后将「记笔记:草稿」改归入 play
        File.WriteAllText(dictPath, $$"""
            {"schemaVersion":1,"updatedAtMs":{{flushedMs + 10}},"categories":[
                {"id":"core","name":"专注","color":"#20B287","keywords":["学习"]},
                {"id":"play","name":"休闲","color":"#F59E0B","keywords":["游戏","记笔记:草稿"]}
            ]}
            """);

        // 重启后重新同步待上传规则：绝不重放旧 core 补丁覆写 Obsidian 新分类
        var restarted = SharedVaultConfig.Load(Root);
        Assert.True(restarted.HasPendingChanges);
        restarted.SaveRules(restarted.Rules);
        Assert.False(restarted.HasPendingChanges);
        var finalDict = JsonNode.Parse(File.ReadAllText(dictPath))!;
        Assert.DoesNotContain("记笔记:草稿", finalDict["categories"]![0]!["keywords"]!.Deserialize<string[]>()!);
        Assert.Contains("记笔记:草稿", finalDict["categories"]![1]!["keywords"]!.Deserialize<string[]>()!);
        Assert.Equal("play", restarted.MatchTarget("obsidian")?.CategoryId);
    }

    [Fact]
    public void DictionaryIsSingleSourceOfTruthAndSupportsMainTitleAndMobilePluginFallback()
    {
        // 1. 子项精确优先于主项，未单独设置的子项回退继承主事项
        const string colonDict = """
            {"schemaVersion":1,"updatedAtMs":10,"categories":[
                {"id":"core","name":"专注","color":"#20B287","keywords":["学习"]},
                {"id":"play","name":"休闲","color":"#F59E0B","keywords":["学习：旧","仅带冒号：子项"]}
            ]}
            """;
        File.WriteAllText(Path.Combine(Shared, "categories-dict.json"), colonDict);
        var config = SharedVaultConfig.Load(Root);
        Assert.Equal("play", config.FindCategory("学习：旧")?.CategoryId);
        Assert.Equal("play", config.FindCategory("学习 : 旧")?.CategoryId);
        Assert.Equal("play", config.FindCategory("仅带冒号：子项")?.CategoryId);
        Assert.Equal("core", config.FindCategory("学习：新子项")?.CategoryId);

        // 2. 词典已加载时取消归类不回退过期 rule.CategoryId
        var staleRule = new PcRule("app", "code", "", "已取消归类", CategoryId: "core");
        Assert.Null(config.CategoryFor(staleRule));

        // 3. ApplyCategoryPatches 清除子事项独立分类绝不误删主事项，也不误删其他子事项
        var patched = SharedVaultConfig.ApplyCategoryPatches(config.Categories, [new CategoryPatch("学习：新子项", null)]);
        Assert.Contains("学习", patched[0].Keywords);
        Assert.Contains("学习：旧", patched[1].Keywords);

        // 4. .obsidian-mobile 插件 data.json 回退读取与首次词典写回
        var mobileVault = Path.Combine(_temp.Root, "MobileVault");
        var pluginDir = Directory.CreateDirectory(Path.Combine(mobileVault, ".obsidian-mobile", "plugins", "obsidian-journal-timeline"));
        File.WriteAllText(Path.Combine(mobileVault, ".obsidian"), "not-a-dir");
        File.WriteAllText(Path.Combine(pluginDir.FullName, "data.json"),
            """{"categoriesUpdatedAtMs":500,"categories":[{"id":"core","name":"专注","color":"#20B287","keywords":["移动词典"]}]}""");
        var mobileCfg = SharedVaultConfig.Load(mobileVault);
        Assert.Equal("日记插件", mobileCfg.DictionarySource);
        Assert.Equal("专注", mobileCfg.FindCategory("移动词典")?.CategoryName);
        mobileCfg.SaveRules([new("app", "editor", "", "新移动事项")], new CategoryPatch("新移动事项", "core"));
        var writtenDict = JsonNode.Parse(File.ReadAllText(Path.Combine(mobileVault, "屏幕时间", "categories-dict.json")))!;
        Assert.True(writtenDict["updatedAtMs"]!.GetValue<long>() > 500);
        Assert.Contains("移动词典", writtenDict["categories"]![0]!["keywords"]!.Deserialize<string[]>()!);
        Assert.Contains("新移动事项", writtenDict["categories"]![0]!["keywords"]!.Deserialize<string[]>()!);
    }

    [Fact]
    public void LedgerNeverAutoClassifiesUnboundAppsAndPreservesBrowserWholeAppRule()
    {
        File.WriteAllText(Path.Combine(Shared, "categories-dict.json"), Dict);
        var config = SharedVaultConfig.Load(Root);
        config.SaveRules([
            new("site", "msedge", "YouTube", "学习"),
            new("app", "chrome", "", "学习")
        ]);
        var date = new DateOnly(2026, 6, 8);
        var start = TimelineAggregator.DayStart(date, TimeZoneInfo.Local);
        using var db = new ScreenTimeDatabase();
        // 显示名恰好叫「学习」但未绑定规则 -> timeline 与 apps 均不得偷打 category
        db.InsertSlice(new(0, "unbound.exe", "学习", "", "随便窗口", start, start + 10_000));
        // 仅有站点绑定的浏览器 -> apps[] 不带 boundItem/category，但 timeline[] 按站点带
        db.InsertSlice(new(0, "msedge.exe", "Edge", "", "视频 - YouTube", start + 10_000, start + 20_000));
        // 显式整程序绑定的浏览器 -> apps[] 正确透传 boundItem 与 category
        db.InsertSlice(new(0, "chrome.exe", "Chrome", "", "任意网页", start + 20_000, start + 30_000));

        Assert.Equal(LedgerResult.Written, VaultLedgerSync.SyncDay(db, Root, date));
        var json = JsonNode.Parse(File.ReadAllText(Path.Combine(Shared, "2026-06", "2026-06-08.pc.json")))!;
        var lines = json["timeline"]!.AsArray();
        var apps = json["apps"]!.AsArray();

        var unboundLine = lines.Single(l => l!["id"]!.GetValue<string>() == "unbound")!;
        Assert.Null(unboundLine["boundItem"]);
        Assert.Null(unboundLine["category"]);
        var unboundApp = apps.Single(a => a!["id"]!.GetValue<string>() == "unbound")!;
        Assert.Null(unboundApp["boundItem"]);
        Assert.Null(unboundApp["category"]);

        var edgeApp = apps.Single(a => a!["id"]!.GetValue<string>() == "msedge")!;
        Assert.Null(edgeApp["boundItem"]);
        Assert.Null(edgeApp["category"]);
        var edgeLine = lines.Single(l => l!["id"]!.GetValue<string>() == "msedge")!;
        Assert.Equal("学习", edgeLine["boundItem"]!.GetValue<string>());
        Assert.Equal("专注", edgeLine["category"]!.GetValue<string>());

        var chromeApp = apps.Single(a => a!["id"]!.GetValue<string>() == "chrome")!;
        Assert.Equal("学习", chromeApp["boundItem"]!.GetValue<string>());
        Assert.Equal("专注", chromeApp["category"]!.GetValue<string>());
    }

    [Fact]
    public void ViewModelSaveRulesRefreshesCanSyncAndLedgersWhenVaultReconnects()
    {
        var day = DateOnly.FromDateTime(DateTime.Today);
        long start = TimelineAggregator.DayStart(day, TimeZoneInfo.Local);
        using var db = new ScreenTimeDatabase();
        db.InsertSlice(new(0, "code.exe", "VS Code", "", "Program.cs", start + 10_000, start + 25_000));
        File.WriteAllText(Path.Combine(Shared, "categories-dict.json"), Dict);
        SettingsStore.Save(new() { DiaryVaultPath = Root });

        // 离线启动查看器
        Directory.Move(Root, Root + "-offline");
        using var vm = new MainViewModel();
        Assert.False(vm.CanSync);

        // 仓库恢复在线后直接保存绑定（不先手动点击刷新）
        Directory.Move(Root + "-offline", Root);
        vm.SaveRules([new("app", "code", "", "编程")]);
        Assert.True(vm.CanSync);
        var ledgerPath = Path.Combine(Shared, day.ToString("yyyy-MM"), $"{day:yyyy-MM-dd}.pc.json");
        Assert.True(File.Exists(ledgerPath));
        var ledger = JsonNode.Parse(File.ReadAllText(ledgerPath))!;
        Assert.Equal("编程", ledger["apps"]![0]!["boundItem"]!.GetValue<string>());
    }

    [Fact]
    public void BindingWindowGuardsSubItemEditsStaleCategoryAndBrowserTopTarget()
    {
        const string multiDict = """
            {"schemaVersion":1,"updatedAtMs":10,"categories":[
                {"id":"core","name":"专注","color":"#20B287","keywords":["学习"]},
                {"id":"play","name":"休闲","color":"#F59E0B","keywords":["游戏"]}
            ]}
            """;
        File.WriteAllText(Path.Combine(Shared, "categories-dict.json"), multiDict);
        var config = SharedVaultConfig.Load(Root);
        Exception? failure = null;
        var thread = new Thread(() =>
        {
            try
            {
                if (Application.Current == null)
                {
                    var app = new PcScreenTime.Viewer.App();
                    app.InitializeComponent();
                }

                static T Control<T>(Window w, string name) => (T)w.FindName(name);

                // 1. 词典已加载时，编辑旧规则不回退过期的 editing.CategoryId
                var staleEditing = new PcRule("app", "code", "", "未归类事项", CategoryId: "core");
                var win1 = new BindingWindow(config, null, staleEditing);
                var pills1 = Control<Panel>(win1, "CategoryPanel").Children.OfType<Button>().ToArray();
                Assert.StartsWith("● ", pills1[0].Content?.ToString()); // 未归类被选中
                Assert.DoesNotContain(pills1.Skip(1), b => b.Content?.ToString()?.StartsWith("● ") == true);
                win1.Close();

                // 2. 编辑同主事项子事项文本时，不覆盖用户手选的分类或「未归类」
                var win2 = new BindingWindow(config, new BindingTarget("code", null, null, "学习：数学"));
                var pills2 = Control<Panel>(win2, "CategoryPanel").Children.OfType<Button>().ToArray();
                var itemBox2 = Control<TextBox>(win2, "ItemBox");
                Assert.StartsWith("● ", pills2[1].Content?.ToString()); // 初始自动命中「专注」
                pills2[0].RaiseEvent(new RoutedEventArgs(Button.ClickEvent)); // 手选「未归类」
                Assert.StartsWith("● ", pills2[0].Content?.ToString());
                itemBox2.Text = "学习：物理"; // 改子事项，主事项仍为「学习」
                Assert.StartsWith("● ", pills2[0].Content?.ToString()); // 仍保持「未归类」
                pills2[2].RaiseEvent(new RoutedEventArgs(Button.ClickEvent)); // 手选「休闲」
                itemBox2.Text = "学习：化学";
                Assert.StartsWith("● ", pills2[2].Content?.ToString()); // 仍保持「休闲」
                itemBox2.Text = "游戏：联机"; // 主事项真正变化，自动切到「休闲」
                Assert.StartsWith("● ", pills2[2].Content?.ToString());
                itemBox2.Text = "学习"; // 主事项再次变为「学习」，自动切回「专注」
                Assert.StartsWith("● ", pills2[1].Content?.ToString());
                win2.Close();

                // 3. 浏览器顶层整程序 Target (Site=null) 默认选「整个程序」，站点子行默认选「按站点」
                var appWin = new BindingWindow(config, new BindingTarget("chrome", null, null, null));
                Assert.Equal(0, Control<ComboBox>(appWin, "ScopeBox").SelectedIndex);
                Assert.Equal("", Control<TextBox>(appWin, "PatternBox").Text);
                appWin.Close();

                var siteWin = new BindingWindow(config, new BindingTarget("chrome", "哔哩哔哩", null, "学习"));
                Assert.Equal(1, Control<ComboBox>(siteWin, "ScopeBox").SelectedIndex);
                Assert.Equal("哔哩哔哩", Control<TextBox>(siteWin, "PatternBox").Text);
                siteWin.Close();
            }
            catch (Exception ex) { failure = ex; }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        thread.Join();
        if (failure != null) throw new Exception("BindingWindow STA 测试失败", failure);
    }

    [Fact]
    public void PreservesOriginalAlphaAndShortHexColorsWhenSavingAndConvertsForWpfDisplay()
    {
        const string alphaDict = """
            {"schemaVersion":1,"updatedAtMs":10,"categories":[
                {"id":"a","name":"科研","color":"#1234","keywords":["阅读"]},
                {"id":"b","name":"休闲","color":"#AABBCC80","keywords":["游戏"]}
            ]}
            """;
        var dictPath = Path.Combine(Shared, "categories-dict.json");
        File.WriteAllText(dictPath, alphaDict);

        var loaded = SharedVaultConfig.Load(Root);
        Assert.Equal("#1234", loaded.Categories[0].Color);
        Assert.Equal("#AABBCC80", loaded.Categories[1].Color);
        Assert.Equal("#1234", loaded.FindCategory("阅读")?.ColorHex);

        loaded.SaveRules([], new CategoryPatch("论文：摘要", "a"));

        var savedDict = JsonNode.Parse(File.ReadAllText(dictPath))!;
        Assert.Equal("#1234", savedDict["categories"]![0]!["color"]!.GetValue<string>());
        Assert.Equal(["阅读", "论文:摘要"], savedDict["categories"]![0]!["keywords"]!.Deserialize<string[]>()!);
        Assert.Equal("#AABBCC80", savedDict["categories"]![1]!["color"]!.GetValue<string>());

        var cachePath = Path.Combine(AppPaths.VaultCacheDirectory(Root), "categories-cache.json");
        var savedCache = JsonNode.Parse(File.ReadAllText(cachePath))!;
        Assert.Equal("#1234", savedCache["categories"]![0]!["color"]!.GetValue<string>());
        Assert.Equal("#AABBCC80", savedCache["categories"]![1]!["color"]!.GetValue<string>());

        Assert.Equal("#112233", SharedVaultConfig.ToDisplayRgbHex("#1234"));
        Assert.Equal("#AABBCC", SharedVaultConfig.ToDisplayRgbHex("#AABBCC80"));
        Assert.Equal("#aabbcc", SharedVaultConfig.ToDisplayRgbHex("#abc"));
        Assert.Equal("#20B287", SharedVaultConfig.ToDisplayRgbHex("#20B287"));
        Assert.Equal("#94A3B8", SharedVaultConfig.ToDisplayRgbHex("not-hex"));
        Assert.Equal("#94A3B8", SharedVaultConfig.ToDisplayRgbHex(null));

        var reloaded = SharedVaultConfig.Load(Root);
        Assert.Equal("#FF112233", ColorPalette.CategoryBrush(reloaded, reloaded.Categories[0], "code").ToString());
        Assert.Equal("#FFAABBCC", ColorPalette.CategoryBrush(reloaded, reloaded.Categories[1], "game").ToString());

        Exception? failure = null;
        var thread = new Thread(() =>
        {
            try
            {
                if (Application.Current == null)
                {
                    var app = new PcScreenTime.Viewer.App();
                    app.InitializeComponent();
                }

                var win = new BindingWindow(reloaded, new BindingTarget("code", null, null, "论文：摘要"));
                var pills = ((Panel)win.FindName("CategoryPanel")).Children.OfType<Button>().ToArray();
                Assert.StartsWith("● ", pills[1].Content?.ToString());
                Assert.Equal("#FF112233", pills[1].BorderBrush.ToString());
                Assert.Equal("#FF112233", pills[1].Foreground.ToString());
                pills[2].RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                Assert.Equal("#FFAABBCC", pills[2].BorderBrush.ToString());
                Assert.Equal("#FFAABBCC", pills[2].Foreground.ToString());

                var headers = ((Panel)win.FindName("Keywords")).Children.OfType<TextBlock>().ToArray();
                Assert.Equal("#FF112233", headers[0].Foreground.ToString());
                Assert.Equal("#FFAABBCC", headers[1].Foreground.ToString());
                win.Close();

                var day = new DateOnly(2026, 6, 9);
                long start = TimelineAggregator.DayStart(day, TimeZoneInfo.Local);
                var timeline = TimelineAggregator.BuildDayTimeline(
                    day,
                    [
                        new(1, "code", "VS Code", "", "paper.md", start, start + 60_000),
                        new(2, "game", "Game", "", "main", start + 60_000, start + 120_000)
                    ],
                    new Dictionary<string, AppMetadata>(),
                    new QueryFilter(0, false, 60_000),
                    TimeZoneInfo.Local);
                reloaded.SaveRules([new("app", "code", "", "论文：摘要"), new("app", "game", "", "游戏")]);
                var chart = new DayTimelineChart { Config = reloaded, Timeline = timeline };
                Assert.NotNull(chart.Timeline);
            }
            catch (Exception ex) { failure = ex; }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        thread.Join();
        if (failure != null) throw new Exception("WPF Alpha 颜色渲染 STA 测试失败", failure);
    }

    [Fact]
    public void RemoteEmptyPcRulesNeverWipesLocalRulesLedgerOrBackupAndRestoresSafely()
    {
        File.WriteAllText(Path.Combine(Shared, "categories-dict.json"), Dict);
        var initial = SharedVaultConfig.Load(Root);
        initial.SaveRules([
            new("app", "antigravity", "", "编程"),
            new("site", "chrome", "GitHub", "学习")
        ]);

        // 模拟手机端整文件覆写 item-bindings.json，带入了 mobileRules 但把 pcRules 清空
        const string mobileOverwrite = """
            {"schemaVersion":1,"pcRules":[],"mobileRules":[{"matchType":"app","packageName":"com.tencent.mobileqq","itemName":"QQ"}],"future":{"keep":true}}
            """;
        File.WriteAllText(FileName, mobileOverwrite);

        // 1. 采集器或查看器重新加载时拦截清空，保留本机规则并标记待同步，底账继续带完整绑定
        var guarded = SharedVaultConfig.Load(Root);
        Assert.Equal(2, guarded.Rules.Count);
        Assert.True(guarded.HasPendingChanges);
        Assert.Equal("共享电脑规则为空，已保留本机绑定", guarded.BindingStatus);
        var localJson = JsonNode.Parse(File.ReadAllText(Path.Combine(AppPaths.VaultCacheDirectory(Root), "item-bindings-local.json")))!;
        Assert.Equal(2, localJson["pcRules"]!.AsArray().Count);
        Assert.True(localJson["pending"]!.GetValue<bool>());

        var date = new DateOnly(2026, 12, 29);
        long start = TimelineAggregator.DayStart(date, TimeZoneInfo.Local);
        using var db = new ScreenTimeDatabase();
        db.InsertSlice(new(0, "antigravity.exe", "Antigravity", "", "项目", start, start + 15_000));
        Assert.Equal(LedgerResult.Written, VaultLedgerSync.SyncDay(db, Root, date));
        var ledger = JsonNode.Parse(File.ReadAllText(Path.Combine(Shared, "2026-12", "2026-12-29.pc.json")))!;
        Assert.Equal("编程", ledger["apps"]![0]!["boundItem"]!.GetValue<string>());

        // 2. 再次加载仍保持受保护状态与明确提示
        var reloaded = SharedVaultConfig.Load(Root);
        Assert.Equal(2, reloaded.Rules.Count);
        Assert.True(reloaded.HasPendingChanges);
        Assert.Equal("共享电脑规则为空，已保留本机绑定", reloaded.BindingStatus);

        // 3. 点击同步本机绑定后写回共享文件，完整保留手机端规则和未知字段
        reloaded.SaveRules(reloaded.Rules);
        Assert.False(reloaded.HasPendingChanges);
        Assert.Equal("已共享", reloaded.BindingStatus);
        var restored = JsonNode.Parse(File.ReadAllText(FileName))!;
        Assert.Equal(2, restored["pcRules"]!.AsArray().Count);
        Assert.Equal("QQ", restored["mobileRules"]![0]!["itemName"]!.GetValue<string>());
        Assert.True(restored["future"]!["keep"]!.GetValue<bool>());

        // 4. 共享文件被整个误删时，同样拦截并可一键恢复
        File.Delete(FileName);
        var afterDelete = SharedVaultConfig.Load(Root);
        Assert.Equal(2, afterDelete.Rules.Count);
        Assert.True(afterDelete.HasPendingChanges);
        afterDelete.SaveRules(afterDelete.Rules);
        Assert.True(File.Exists(FileName));
        Assert.Equal(2, SharedVaultConfig.Load(Root).Rules.Count);
    }

    [Fact]
    public void SavingNonEmptyRulesRecoversFromRemoteEmptyOverwriteWhileExplicitClearStillWorks()
    {
        File.WriteAllText(Path.Combine(Shared, "categories-dict.json"), Dict);
        var online = SharedVaultConfig.Load(Root);
        online.SaveRules([
            new("app", "code", "", "编程"),
            new("app", "editor", "", "学习")
        ]);

        // 1. 已打开未刷新的实例遇到手机端覆盖为空后直接新增规则，应保留全部本机规则及手机端规则
        var openWindow = SharedVaultConfig.Load(Root);
        File.WriteAllText(FileName, """{"schemaVersion":1,"pcRules":[],"mobileRules":[{"name":"手机1"}]}""");
        openWindow.SaveRules([.. openWindow.Rules, new("app", "notes", "", "编辑器")]);
        Assert.False(openWindow.HasPendingChanges);
        var afterOpenSave = JsonNode.Parse(File.ReadAllText(FileName))!;
        Assert.Equal(3, afterOpenSave["pcRules"]!.AsArray().Count);
        Assert.Equal("手机1", afterOpenSave["mobileRules"]![0]!["name"]!.GetValue<string>());

        // 2. 离线新增期间共享文件被覆盖为空，上线同步不应把未改动旧规则误判为远端删除
        Directory.Move(Root, Root + "-offline");
        var offline = SharedVaultConfig.Load(Root);
        offline.SaveRules([.. offline.Rules, new("app", "term", "", "编程")]);
        File.WriteAllText(
            Path.Combine(Root + "-offline", "屏幕时间", "item-bindings.pc.json"),
            """{"schemaVersion":1,"pcRules":[],"mobileRules":[{"name":"手机2"}]}""");
        Directory.Move(Root + "-offline", Root);

        var reconnected = SharedVaultConfig.Load(Root);
        reconnected.SaveRules(reconnected.Rules);
        var afterOfflineSync = JsonNode.Parse(File.ReadAllText(FileName))!;
        Assert.Equal(4, afterOfflineSync["pcRules"]!.AsArray().Count);
        Assert.Equal("手机2", afterOfflineSync["mobileRules"]![0]!["name"]!.GetValue<string>());

        // 3. 用户在本机主动清空全部规则仍正常生效、不误触发护栏，且本机保留最后非空快照
        var backupPath = Path.Combine(AppPaths.VaultCacheDirectory(Root), "item-bindings-backup.json");
        Assert.True(File.Exists(backupPath));
        reconnected.SaveRules([]);
        var cleared = SharedVaultConfig.Load(Root);
        Assert.Empty(cleared.Rules);
        Assert.False(cleared.HasPendingChanges);
        Assert.Equal("已共享", cleared.BindingStatus);
        var backupJson = JsonNode.Parse(File.ReadAllText(backupPath))!;
        Assert.Equal(4, backupJson["pcRules"]!.AsArray().Count);
    }

    [Fact]
    public void LegacyMergedBindingsMigratesOnceToDedicatedPcFileWithoutTouchingLegacyOrMobile()
    {
        File.WriteAllText(Path.Combine(Shared, "categories-dict.json"), Dict);
        var legacyPath = Path.Combine(Shared, "item-bindings.json");
        const string legacyContent = """
            {"schemaVersion":1,"pcRules":[{"matchType":"app","processName":"code","pattern":"","itemName":"编程"}],"mobileRules":[{"matchType":"app","packageName":"com.tencent.mobileqq","itemName":"QQ"}]}
            """;
        File.WriteAllText(legacyPath, legacyContent);

        var loaded = SharedVaultConfig.Load(Root);
        Assert.Single(loaded.Rules);
        Assert.Equal("编程", loaded.MatchTarget("code")?.ItemName);
        Assert.True(File.Exists(FileName));
        var migratedJson = JsonNode.Parse(File.ReadAllText(FileName))!;
        Assert.Equal("pc", migratedJson["device"]!.GetValue<string>());
        Assert.Null(migratedJson["mobileRules"]);
        Assert.Single(migratedJson["pcRules"]!.AsArray());
        // 旧合并文件保持原样只读不覆写，手机端仍可无损迁移 mobileRules
        Assert.Equal(legacyContent, File.ReadAllText(legacyPath));
    }

    [Fact]
    public void HierarchyTitleNormalizationAndIndependentSubItemCategorization()
    {
        Assert.Equal("手机:背单词", SharedVaultConfig.NormalizeHierarchyTitle("  手机 ： 背单词  "));
        Assert.Equal("手机:背单词", SharedVaultConfig.NormalizeHierarchyTitle("手机 : 背单词"));
        Assert.Equal("手机", SharedVaultConfig.NormalizeHierarchyTitle("手机:"));
        Assert.Equal("手机", SharedVaultConfig.NormalizeHierarchyTitle("手机 ：  "));
        Assert.Equal("学习", SharedVaultConfig.NormalizeHierarchyTitle("  学习  "));
        Assert.Equal("", SharedVaultConfig.NormalizeHierarchyTitle("   "));

        const string multiDict = """
            {"schemaVersion":1,"updatedAtMs":10,"categories":[
                {"id":"core","name":"专注","color":"#20B287","keywords":["学习"]},
                {"id":"play","name":"休闲","color":"#F59E0B","keywords":["手机"]}
            ]}
            """;
        var dictPath = Path.Combine(Shared, "categories-dict.json");
        File.WriteAllText(dictPath, multiDict);

        // 1. 未单独设的子项继承主项分类
        var cfg = SharedVaultConfig.Load(Root);
        Assert.Equal("play", cfg.FindCategory("手机:刷视频")?.CategoryId);
        Assert.Equal("play", cfg.FindCategory("手机 ： 刷视频")?.CategoryId);

        // 2. 为子项设置独立分类不篡改主项，子项查表优先覆盖主项
        cfg.SaveRules([new("app", "anki", "", "手机 ： 背单词")], new CategoryPatch("手机 ： 背单词", "core"));
        var afterOverride = SharedVaultConfig.Load(Root);
        Assert.Equal("core", afterOverride.FindCategory("手机:背单词")?.CategoryId);
        Assert.Equal("core", afterOverride.FindCategory("手机 ： 背单词")?.CategoryId);
        Assert.Equal("play", afterOverride.FindCategory("手机")?.CategoryId);
        Assert.Equal("play", afterOverride.FindCategory("手机:刷视频")?.CategoryId);
        var dict1 = JsonNode.Parse(File.ReadAllText(dictPath))!;
        Assert.Contains("手机:背单词", dict1["categories"]![0]!["keywords"]!.Deserialize<string[]>()!);
        Assert.Contains("手机", dict1["categories"]![1]!["keywords"]!.Deserialize<string[]>()!);

        // 3. 将子项改回同主项分类 play：仅移除子项独立词条，干净回退继承主项
        afterOverride.SaveRules(afterOverride.Rules, new CategoryPatch("手机:背单词", "play"));
        var afterSameAsMain = SharedVaultConfig.Load(Root);
        Assert.Equal("play", afterSameAsMain.FindCategory("手机:背单词")?.CategoryId);
        Assert.Null(afterSameAsMain.FindExactCategory("手机:背单词"));
        var dict2 = JsonNode.Parse(File.ReadAllText(dictPath))!;
        Assert.DoesNotContain("手机:背单词", dict2["categories"]![0]!["keywords"]!.Deserialize<string[]>()!);
        Assert.DoesNotContain("手机:背单词", dict2["categories"]![1]!["keywords"]!.Deserialize<string[]>()!);
        Assert.Contains("手机", dict2["categories"]![1]!["keywords"]!.Deserialize<string[]>()!);

        // 4. 再次独立归类后清空（null）：仅移除子项词条，绝不篡改主项，子项回退继承主项
        afterSameAsMain.SaveRules(afterSameAsMain.Rules, new CategoryPatch("手机:背单词", "core"));
        Assert.Equal("core", SharedVaultConfig.Load(Root).FindCategory("手机:背单词")?.CategoryId);
        var cfgBeforeClear = SharedVaultConfig.Load(Root);
        cfgBeforeClear.SaveRules(cfgBeforeClear.Rules, new CategoryPatch("手机:背单词", null));
        var afterClear = SharedVaultConfig.Load(Root);
        Assert.Null(afterClear.FindExactCategory("手机:背单词"));
        Assert.Equal("play", afterClear.FindCategory("手机")?.CategoryId);
        Assert.Equal("play", afterClear.FindCategory("手机:背单词")?.CategoryId);
    }

    [Fact]
    public void BindingWindowRefreshesSubItemPillsShowsInheritanceHintAndCommitsNormalizedItem()
    {
        const string multiDict = """
            {"schemaVersion":1,"updatedAtMs":10,"categories":[
                {"id":"core","name":"专注","color":"#20B287","keywords":["学习","手机:背单词"]},
                {"id":"play","name":"休闲","color":"#F59E0B","keywords":["手机"]}
            ]}
            """;
        var dictPath = Path.Combine(Shared, "categories-dict.json");
        File.WriteAllText(dictPath, multiDict);
        var config = SharedVaultConfig.Load(Root);
        Exception? failure = null;

        var thread = new Thread(() =>
        {
            try
            {
                if (Application.Current == null)
                {
                    var app = new PcScreenTime.Viewer.App();
                    app.InitializeComponent();
                }

                static T Control<T>(Window w, string name) => (T)w.FindName(name);

                // 1. 初始「手机:刷视频」继承「手机」的休闲，显示防呆继承提示；切到「手机:背单词」立即切换至专注
                var win = new BindingWindow(config, new BindingTarget("anki", null, null, "手机:刷视频"));
                var pills = Control<Panel>(win, "CategoryPanel").Children.OfType<Button>().ToArray();
                var itemBox = Control<TextBox>(win, "ItemBox");
                var label = Control<TextBlock>(win, "CategoryLabel");

                Assert.StartsWith("● ", pills[2].Content?.ToString()); // 休闲
                Assert.Contains("不设子项独立分类（跟随主事项归入 休闲）", label.Text);

                itemBox.Text = "手机 ： 背单词";
                Assert.StartsWith("● ", pills[1].Content?.ToString()); // 立即刷新到 专注
                Assert.Contains("手机:背单词", label.Text);

                // 选中「未归类」或与主事项相同的「休闲」均显示防呆提示，提交时生成移除独立词条补丁
                pills[0].RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                Assert.Contains("不设子项独立分类（跟随主事项归入 休闲）", label.Text);
                Assert.True(win.TryCommit());
                Assert.Equal(new CategoryPatch("手机:背单词", null), win.CategoryEdit);
                Assert.Equal("play", win.Result!.CategoryId);

                pills[2].RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                Assert.Contains("不设子项独立分类（跟随主事项归入 休闲）", label.Text);
                Assert.True(win.TryCommit());
                Assert.Equal(new CategoryPatch("手机:背单词", null), win.CategoryEdit);
                win.Close();

                // 2. 给未独立归类的子项「手机 ： 刷视频」设独立分类「专注」，提交完整规范化项名
                var win2 = new BindingWindow(config, new BindingTarget("bilibili", null, null, "手机 ： 刷视频"));
                var pills2 = Control<Panel>(win2, "CategoryPanel").Children.OfType<Button>().ToArray();
                pills2[1].RaiseEvent(new RoutedEventArgs(Button.ClickEvent)); // 专注
                Assert.True(win2.TryCommit());
                Assert.Equal(new CategoryPatch("手机:刷视频", "core"), win2.CategoryEdit);
                Assert.Equal("core", win2.Result!.CategoryId);
                win2.Close();
            }
            catch (Exception ex) { failure = ex; }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        thread.Join();
        if (failure != null) throw new Exception("BindingWindow 子项独立分类 STA 测试失败", failure);
    }

    [Fact]
    public void SecondLevelSubItemsAreBlockedFromBindingButPreservedInDictionary()
    {
        const string threeLevelDict = """
            {"schemaVersion":1,"updatedAtMs":10,"categories":[
                {"id":"core","name":"专注","color":"#20B287","keywords":["电脑","电脑:浏览器:查文献"]},
                {"id":"play","name":"休闲","color":"#F59E0B","keywords":["电脑:浏览器:看番","电脑:游戏"]}
            ]}
            """;
        File.WriteAllText(Path.Combine(Shared, "categories-dict.json"), threeLevelDict);
        var config = SharedVaultConfig.Load(Root);

        // 1. 归一化支持多级全半角冒号，且 FindCategory 三层精确查表正常
        Assert.Equal("电脑:浏览器:看番", SharedVaultConfig.NormalizeHierarchyTitle(" 电脑 ： 浏览器 : 看番 "));
        Assert.True(SharedVaultConfig.IsSecondLevelSubItem("电脑:浏览器:看番"));
        Assert.False(SharedVaultConfig.IsSecondLevelSubItem("电脑:游戏"));
        Assert.Equal("play", config.FindCategory("电脑 ： 浏览器 ： 看番")?.CategoryId);

        // 2. SaveRules 禁止直接绑定到二级子事项
        Assert.Throws<InvalidOperationException>(() =>
            config.SaveRules([new("app", "chrome", "", "电脑:浏览器:看番")]));

        // 3. ApplyCategoryPatches 跳过二级子事项，绝不误删词典中已有的三级词条（即使目标分类与主事项相同）
        var patched = SharedVaultConfig.ApplyCategoryPatches(
            config.Categories,
            [new CategoryPatch("电脑:浏览器:查文献", "core"), new CategoryPatch("电脑:浏览器:看番", null)]
        );
        Assert.Contains("电脑:浏览器:查文献", patched[0].Keywords);
        Assert.Contains("电脑:浏览器:看番", patched[1].Keywords);

        // 4. BindingWindow 候选按钮过滤二级子事项，手动输入二级子事项时拦截保存
        Exception? failure = null;
        var thread = new Thread(() =>
        {
            try
            {
                if (Application.Current == null)
                {
                    var app = new PcScreenTime.Viewer.App();
                    app.InitializeComponent();
                }
                static T Control<T>(Window w, string name) => (T)w.FindName(name);
                var win = new BindingWindow(config, new BindingTarget("chrome", "Bilibili", null, "电脑:浏览器:看番"));
                var keywordButtons = Control<Panel>(win, "Keywords").Children
                    .OfType<WrapPanel>()
                    .SelectMany(p => p.Children.OfType<Button>())
                    .Select(b => b.Content?.ToString() ?? "")
                    .ToArray();
                Assert.Contains("电脑", keywordButtons);
                Assert.Contains("电脑:游戏", keywordButtons);
                Assert.DoesNotContain("电脑:浏览器:查文献", keywordButtons);
                Assert.DoesNotContain("电脑:浏览器:看番", keywordButtons);

                Assert.False(win.TryCommit());
                var hint = Control<TextBlock>(win, "Hint");
                Assert.Contains("二级子事项", hint.Text);
                foreach (var item in new[] { ":主:一:二", "：主：一：二", "：主", ":主" })
                {
                    Control<TextBox>(win, "ItemBox").Text = item;
                    Assert.False(win.TryCommit());
                    Assert.Contains("主事项不能为空", hint.Text);
                }
                win.Close();
            }
            catch (Exception ex) { failure = ex; }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        thread.Join();
        if (failure != null) throw new Exception("BindingWindow 二级子事项拦截 STA 测试失败", failure);
    }

    [Fact]
    public void MissingIndependentFileNeverReimportsLegacyEvenAfterIntentionalClear()
    {
        var legacy = Path.Combine(Shared, "item-bindings.json");
        File.WriteAllText(legacy, """{"schemaVersion":1,"pcRules":[{"matchType":"app","processName":"code","itemName":"旧"}]}""");
        var config = SharedVaultConfig.Load(Root);
        config.SaveRules([new("app", "code", "", "新")]);
        var backup = Path.Combine(AppPaths.VaultCacheDirectory(Root), "item-bindings-backup.json");
        var bytes = File.ReadAllBytes(backup);
        File.Delete(FileName);
        var guarded = SharedVaultConfig.Load(Root);
        Assert.True(guarded.HasPendingChanges);
        Assert.False(File.Exists(FileName));
        Assert.Equal("新", guarded.MatchTarget("code")?.ItemName);
        Assert.Equal(bytes, File.ReadAllBytes(backup));
        guarded.SaveRules([]);
        File.Delete(FileName);
        Assert.Empty(SharedVaultConfig.Load(Root).Rules);
        Assert.False(File.Exists(FileName));
        Assert.Equal(bytes, File.ReadAllBytes(backup));
    }

    [Fact]
    public void LegacyCacheMovesOnlyToOwningVaultAndKeepsOfflineEditsAndBackup()
    {
        var other = Path.Combine(_temp.Root, "Other");
        Directory.CreateDirectory(Path.Combine(other, ".obsidian"));
        File.WriteAllText(Path.Combine(Shared, "categories-dict.json"), Dict);
        SharedVaultConfig.Load(Root).SaveRules([new("app", "code", "", "编程")]);
        Directory.Move(Root, Root + "-offline");
        SharedVaultConfig.Load(Root).SaveRules([new("app", "code", "", "离线")], new("离线", "core"));
        var dir = AppPaths.VaultCacheDirectory(Root);
        var originals = Directory.GetFiles(dir).ToDictionary(f => Path.GetFileName(f), File.ReadAllBytes);
        foreach (var name in originals.Keys)
            File.Move(Path.Combine(dir, name), Path.Combine(AppPaths.GetDataDirectory(), name));
        SharedVaultConfig.Load(other).SaveRules([new("app", "code", "", "其他")]);
        var back = SharedVaultConfig.Load(Path.Combine(Root, "."));
        Assert.True(back.HasPendingChanges);
        Assert.Equal("离线", back.MatchTarget("code")?.ItemName);
        Assert.Equal("core", back.FindCategory("离线")?.CategoryId);
        foreach (var pair in originals) Assert.Equal(pair.Value, File.ReadAllBytes(Path.Combine(dir, pair.Key)));
        Directory.Move(Root + "-offline", Root);
        back.SaveRules(back.Rules);
        Assert.Equal("其他", SharedVaultConfig.Load(other).MatchTarget("code")?.ItemName);
        Assert.Equal("离线", SharedVaultConfig.Load(Root).MatchTarget("code")?.ItemName);
    }

    [Fact]
    public void InvalidRulesRemainEditableButNeverMatchOrExport()
    {
        File.WriteAllText(Path.Combine(Shared, "categories-dict.json"), Dict.Replace("学习", "学习\",\"学习:课\",\"学习:课:一"));
        File.WriteAllText(FileName, """
            {"schemaVersion":1,"pcRules":[{"matchType":"app","processName":"code","itemName":"学习:课:一"},
            {"matchType":"app","processName":"game","itemName":"学习：课：二","custom":12}]}
            """);
        var cfg = SharedVaultConfig.Load(Root);
        Assert.Equal(2, cfg.Rules.Count);
        Assert.Null(cfg.MatchTarget("code"));
        Assert.Equal("core", cfg.FindCategory("学习:课:一")?.CategoryId);
        Assert.Null(cfg.FindCategory("学习:课:二"));
        using var db = new ScreenTimeDatabase();
        var today = DateOnly.FromDateTime(DateTime.Today);
        long start = TimelineAggregator.DayStart(today, TimeZoneInfo.Local);
        db.InsertSlice(new(0, "code", "程序", "", "记录", start, start + 10_000));
        Assert.Equal(LedgerResult.Written, VaultLedgerSync.SyncDay(db, Root, today));
        Assert.DoesNotContain("boundItem", File.ReadAllText(Path.Combine(Shared, $"{today:yyyy-MM}", $"{today:yyyy-MM-dd}.pc.json")));
        Assert.Throws<InvalidOperationException>(() => cfg.SaveRules([cfg.Rules[0] with { ItemName = "学习:课:三" }]));
        cfg.SaveRules(cfg.Rules.Skip(1));
        var remaining = Assert.Single(cfg.Rules);
        Assert.Equal(12, remaining.Extra!["custom"].GetInt32());
        Assert.Null(cfg.MatchTarget("game"));
        cfg.SaveRules([remaining with { ItemName = "游戏" }]);
        Assert.Equal("游戏", cfg.MatchTarget("game")?.ItemName);
    }

    [Theory]
    [InlineData(":主:一:二")]
    [InlineData("：主：一：二")]
    [InlineData(":主")]
    [InlineData("：主")]
    public void EmptyMainIsNeverBindable(string item)
    {
        Assert.False(SharedVaultConfig.IsBindableItem(item));
        Assert.Equal(SharedVaultConfig.IsSecondLevelSubItem(item.Replace('：', ':')),
            SharedVaultConfig.IsSecondLevelSubItem(item));
        Assert.Throws<InvalidOperationException>(() => SharedVaultConfig.Load(Root).SaveRules([new("app", "code", "", item)]));
    }

    [Fact]
    public async Task OnlineBindingFailureRetainsIntentAndViewerRefreshRetriesOnlyBinding()
    {
        var dict = Path.Combine(Shared, "categories-dict.json");
        File.WriteAllText(dict, Dict);
        File.WriteAllText(FileName, """{"schemaVersion":1,"pcRules":[]}""");
        SettingsStore.Save(new() { DiaryVaultPath = Root });
        using var vm = new MainViewModel();
        await vm.WaitForBackgroundSyncAsync();
        using (File.Open(FileName, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            var error = Assert.Throws<IOException>(() =>
                vm.SaveRules([new("app", "code", "", "新增")], new("新增", "core")));
            Assert.Contains("词典已同步", error.Message);
            Assert.True(vm.CanUploadRules);
            Assert.Equal("新增", SharedVaultConfig.Load(Root).MatchTarget("code")?.ItemName);
            Assert.Contains("新增", File.ReadAllText(dict));
        }
        File.WriteAllText(dict, Dict);
        vm.LoadAll(true);
        await vm.WaitForBackgroundSyncAsync();
        Assert.False(vm.Config.HasPendingChanges);
        Assert.Equal(Dict, File.ReadAllText(dict));
        Assert.Contains("新增", File.ReadAllText(FileName));
    }

    [Fact]
    public void FirstIndependentFileEvenWhenLockedPreventsLegacyRollback()
    {
        File.WriteAllText(Path.Combine(Shared, "item-bindings.json"),
            """{"schemaVersion":1,"pcRules":[{"matchType":"app","processName":"code","itemName":"旧"}]}""");
        using (File.Open(FileName, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            SharedVaultConfig.Load(Root);
        File.Delete(FileName);
        Assert.Empty(SharedVaultConfig.Load(Root).Rules);
        Assert.False(File.Exists(FileName));
    }

    [Fact]
    public void OfflineMergeKeepsInvalidRemoteRulesIsolatedAndAllowsBulkCleanup()
    {
        SharedVaultConfig.Load(Root).SaveRules([new("app", "code", "", "原有")]);
        Directory.Move(Root, Root + "-offline");
        SharedVaultConfig.Load(Root).SaveRules([new("app", "code", "", "本机")]);
        Directory.Move(Root + "-offline", Root);
        File.WriteAllText(FileName, """
            {"schemaVersion":1,"pcRules":[{"matchType":"app","processName":"game","itemName":"旧:项:一"},
            {"matchType":"window","processName":"code","pattern":"test","itemName":"旧：项：二"}]}
            """);
        var cfg = SharedVaultConfig.Load(Root);
        cfg.SaveRules(cfg.Rules);
        Assert.Equal(3, cfg.Rules.Count);
        Assert.Null(cfg.MatchTarget("game"));
        Assert.Equal("本机", cfg.Match("code", "test")?.ItemName);
        cfg.SaveRules(cfg.Rules.Where(r => SharedVaultConfig.IsBindableItem(r.ItemName)));
        Assert.Equal("本机", Assert.Single(SharedVaultConfig.Load(Root).Rules).ItemName);
    }
}
