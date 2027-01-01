using System.Diagnostics;
using System.Text;
using PcScreenTime.Collector;
using PcScreenTime.Core.Config;
using PcScreenTime.Core.Models;
using PcScreenTime.Core.Storage;
using PcScreenTime.Viewer.Services;
using PcScreenTime.Viewer.ViewModels;

namespace PcScreenTime.Core.Tests;

[Collection("Data directory")]
public class CollectorViewerTests : IDisposable
{
    private const string Variable = "PCSCREENTIME_DATA_DIR";
    private readonly string? _original = Environment.GetEnvironmentVariable(Variable);
    private readonly TempDirectory _temp = new();
    private static readonly AppMetadata Editor = new("editor", "编辑器", "", null, 1);

    public CollectorViewerTests() => Environment.SetEnvironmentVariable(Variable, $"  {_temp.Root}  ");

    public void Dispose()
    {
        Environment.SetEnvironmentVariable(Variable, _original);
        _temp.Dispose();
    }

    [Fact]
    public async Task PowerShellScriptsResolveRelativePathsFromTheShellLocation()
    {
        string scripts = Path.Combine(AppContext.BaseDirectory, "scripts");
        string expected = Path.Combine(_temp.Root, "rel-smoke");
        Environment.SetEnvironmentVariable(Variable, expected);
        // 仅读取并运行目标函数，单元测试不启动采集、不访问注册表。
        const string commands = """
            $ErrorActionPreference = 'Stop'
            Set-Location -LiteralPath $env:TEST_SHELL_LOCATION
            $env:PCSCREENTIME_DATA_DIR = '  .\rel-smoke  '
            foreach ($script in 'start-collector.ps1','status.ps1','stop-collector.ps1') {
                $path = Join-Path $env:TEST_SCRIPTS $script
                $ast = [Management.Automation.Language.Parser]::ParseFile($path,[ref]$null,[ref]$null)
                $func = $ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-DataDirectoryInfo'},$true)
                . ([scriptblock]::Create($func.Extent.Text))
                $info = Get-DataDirectoryInfo
                if ($info.FullDir -ne (Join-Path $pwd 'rel-smoke') -or $info.MutexName -ne $env:TEST_MUTEX) { throw $script }
            }
            """;
        var start = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"))
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardError = true,
            WorkingDirectory = scripts,
            Arguments = "-NoProfile -NonInteractive -EncodedCommand " +
                Convert.ToBase64String(Encoding.Unicode.GetBytes(commands))
        };
        start.Environment["TEST_SHELL_LOCATION"] = _temp.Root;
        start.Environment["TEST_SCRIPTS"] = scripts;
        start.Environment["TEST_MUTEX"] = AppPaths.CollectorMutexName();
        using var process = Process.Start(start)!;
        string error = await process.StandardError.ReadToEndAsync();
        await process.WaitForExitAsync();
        Assert.True(process.ExitCode == 0, error);
    }

    [Fact]
    public void StatusFollowsOnlyTheSelectedDataDirectory()
    {
        Assert.Equal(_temp.Root, AppPaths.GetDataDirectory());
        Assert.False(CollectorStatusChecker.IsCollectorRunning());
        using (var mutex = new Mutex(false, AppPaths.CollectorMutexName()))
        {
            Assert.True(CollectorStatusChecker.IsCollectorRunning());
            Environment.SetEnvironmentVariable(Variable, Path.Combine(_temp.Root, "second"));
            Assert.False(CollectorStatusChecker.IsCollectorRunning());
            Environment.SetEnvironmentVariable(Variable, _temp.Root.ToUpperInvariant() + "\\");
            Assert.True(CollectorStatusChecker.IsCollectorRunning());
        }
        Assert.False(CollectorStatusChecker.IsCollectorRunning());
    }

    [Fact]
    public void EnsureCollectorRunningResolvesExecutableAndShortCircuitsWhenActive()
    {
        string fakeDist = Path.Combine(_temp.Root, "fake-dist");
        Directory.CreateDirectory(fakeDist);
        Assert.Null(CollectorStatusChecker.ResolveCollectorExecutablePath(fakeDist));
        Assert.False(CollectorStatusChecker.TryEnsureCollectorRunning(fakeDist, waitMs: 0));

        string fakeExe = Path.Combine(fakeDist, "PcScreenTime.Collector.exe");
        File.WriteAllBytes(fakeExe, Array.Empty<byte>());
        Assert.Equal(fakeExe, CollectorStatusChecker.ResolveCollectorExecutablePath(fakeDist));

        using var mutex = new Mutex(false, AppPaths.CollectorMutexName());
        Assert.True(CollectorStatusChecker.TryEnsureCollectorRunning(fakeDist, waitMs: 0));
    }

    [Theory]
    [InlineData("Switch")]
    [InlineData("Checkpoint")]
    [InlineData("Finish")]
    public void RewindDoesNotConfirmInactiveTail(string operation)
    {
        using var db = new ScreenTimeDatabase();
        var writer = new SliceWriter(db);
        writer.Switch(Editor, "前台", 1000, 1000);
        writer.Checkpoint(9000, 8500);
        if (operation == "Switch") writer.Switch(Editor, "自动标题", 5000, 3000);
        if (operation == "Checkpoint") writer.Checkpoint(5000, 3000);
        Assert.Equal(0, db.GetSliceCount());
        writer.Finish(6000, 3000);
        var slice = Assert.Single(db.QuerySlicesInRange(0, 10000));
        Assert.Equal((1000L, 3000L), (slice.StartMs, slice.EndMs));
    }

    [Fact]
    public void RewindBeforeActiveStartDropsFutureQueueAndRestartsAtCurrentTime()
    {
        using var db = new ScreenTimeDatabase();
        var writer = new SliceWriter(db);
        writer.Switch(Editor, "旧", 5000, 5000);
        writer.Switch(Editor, "中", 7000, 5000);
        writer.Switch(Editor, "新", 8000, 5000);
        writer.Checkpoint(1000, 1000);
        writer.Switch(Editor, "自动改名", 4000, 2000);
        Assert.Equal(0, db.GetSliceCount());
        writer.Finish(9000, 2000);
        var slice = Assert.Single(db.QuerySlicesInRange(0, 10000));
        Assert.Equal(("新", 1000L, 2000L), (slice.WindowTitle, slice.StartMs, slice.EndMs));
    }

    [Fact]
    public void NormalClockPreservesConfirmedPlaybackAndClampsFutureInput()
    {
        using var db = new ScreenTimeDatabase();
        var writer = new SliceWriter(db);
        writer.Switch(Editor, "播放", 1000, 9000);
        writer.Checkpoint(3000, 3000);
        writer.Switch(Editor, "自动改名", 4000, 1000);
        writer.Finish(6000, 1000);
        Assert.Equal(3000, Assert.Single(db.QuerySlicesInRange(0, 10000)).EndMs);
    }

    [Fact]
    public void RefreshUsesCurrentShellSettingAndUpdatesFilterWhenSettingsChange()
    {
        using var db = new ScreenTimeDatabase();
        long t = MainViewModel.GetLocalDayStartMs(DateOnly.FromDateTime(DateTime.Today));
        db.InsertSlice(new(0, "explorer", "桌面", "", "桌面", t, t + 8000));
        db.InsertSlice(new(0, "editor", "旧名", "", "", t + 8000, t + 9000));
        SettingsStore.Save(new() { HideSystemShell = false, MinSliceDurationMs = 3000 });
        using var vm = new MainViewModel();
        Assert.True(vm.FilterShortAndShell);
        Assert.True(vm.IsDetailTab);
        // 明细流水始终过滤系统桌面/锁屏干扰项，应用排行与时间条则遵循顶栏配置开关。
        Assert.Equal("explorer", Assert.Single(vm.CurrentDayTimeline!.Slices).ProcessName);
        Assert.Empty(vm.DetailFlowGroups);
        vm.FilterShortAndShell = false;
        vm.LoadAll(true);
        Assert.Equal(2, vm.CurrentDayTimeline!.Slices.Count);
        Assert.Equal("editor", Assert.Single(vm.DetailSlices).ProcessName);
        SettingsStore.Save(new() { HideSystemShell = true, MinSliceDurationMs = 0 });
        vm.RefreshCommand.Execute(null);
        Assert.True(vm.FilterShortAndShell);
        Assert.Equal("editor", Assert.Single(vm.DetailSlices).ProcessName);
        SettingsStore.Save(new() { HideSystemShell = false, MinSliceDurationMs = 0 });
        vm.LoadAll(true);
        Assert.False(vm.FilterShortAndShell);
        Assert.Equal(2, vm.CurrentDayTimeline!.Slices.Count);
        Assert.Equal("editor", Assert.Single(vm.DetailSlices).ProcessName);
    }

    [Fact]
    public void RefreshRebindsGrowingOrShiftedSessionAndDropsRemovedSelection()
    {
        using var db = new ScreenTimeDatabase();
        long t = MainViewModel.GetLocalDayStartMs(DateOnly.FromDateTime(DateTime.Today));
        void Add(long start, long end) => db.InsertSlice(new(0, "editor", "编辑器", "", start.ToString(), t + start, t + end));
        Add(10000, 20000);
        Add(500000, 600000);
        using var vm = new MainViewModel();
        vm.SelectedSession = vm.CurrentDayTimeline!.Sessions.First();
        Add(20000, 30000);
        vm.LoadAll(true);
        Assert.Same(vm.CurrentDayTimeline.Sessions.First(), vm.SelectedSession);
        Assert.Equal(2, vm.DetailSlices.Count);
        Add(0, 10000);
        vm.LoadAll(true);
        Assert.Same(vm.CurrentDayTimeline.Sessions.First(), vm.SelectedSession);
        Assert.Equal(3, vm.DetailSlices.Count);
        SettingsStore.Save(new() { MinSliceDurationMs = 20000 });
        vm.LoadAll(true);
        Assert.Null(vm.SelectedSession);
        Assert.Equal(t + 500000, Assert.Single(vm.DetailSlices).StartMs);
    }

    [Fact]
    public void DetailsSearchTheDisplayedMetadataNameAndNormalizedTitle()
    {
        using var db = new ScreenTimeDatabase();
        long t = MainViewModel.GetLocalDayStartMs(DateOnly.FromDateTime(DateTime.Today));
        db.InsertSlice(new(0, "Editor.exe", "旧名", "", "   ", t, t + 8000));
        db.UpsertAppMetadata(Editor);
        using var vm = new MainViewModel();
        foreach (string term in new[] { "编辑器", "无标题窗口", "EDITOR" })
        {
            vm.SearchKeyword = term;
            var item = Assert.Single(vm.DetailSlices);
            Assert.Equal(Assert.Single(vm.AppRankings).DisplayName, item.DisplayName);
            Assert.Equal("（无标题窗口）", item.WindowTitle);
        }
        vm.SearchKeyword = "新版";
        Assert.Empty(vm.DetailSlices);
        db.UpsertAppMetadata(Editor with { DisplayName = "新版编辑器" });
        vm.LoadAll(true);
        Assert.Equal("新版编辑器", Assert.Single(vm.DetailSlices).DisplayName);
    }
}
