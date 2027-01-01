using System.Collections.ObjectModel;
using System.Globalization;
using System.Windows;
using System.Windows.Input;
using PcScreenTime.Core.Config;
using PcScreenTime.Core.Engine;
using PcScreenTime.Core.Export;
using PcScreenTime.Core.Models;
using PcScreenTime.Core.Storage;
using PcScreenTime.Viewer.Models;
using PcScreenTime.Viewer.Services;

namespace PcScreenTime.Viewer.ViewModels;

public sealed class MainViewModel : ObservableObject, IDisposable
{
    private static readonly string[] WeekdayShortNames = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

    private sealed record BgSyncRequest(string Root, long Version, CancellationToken Binding);
    private CancellationTokenSource _bindingCts = new();
    private readonly SortedDictionary<DateOnly, string> _ledgerErrors = new();
    private string _statusRoot = "";

    private readonly string _dbPath;
    private readonly ScreenTimeDatabase _database;
    private readonly SynchronizationContext? _uiContext;
    private readonly SemaphoreSlim _bgSyncGate = new(1, 1);
    private readonly CancellationTokenSource _disposeCts = new();
    private readonly object _bgSyncLock = new();
    private readonly IconCache _iconCache = new();
    private UserSettings _settings;
    private IReadOnlyDictionary<string, AppMetadata> _metadata = new Dictionary<string, AppMetadata>();
    private BgSyncRequest? _pendingBgSync;
    private bool _bgSyncRunning;
    private Task _activeBgSyncTask = Task.CompletedTask;
    private long _ledgerVersion;
    private bool _disposed;

    private bool _isCollectorRunning;
    private bool _isDayView = true;
    private DateOnly _selectedDate = DateOnly.FromDateTime(DateTime.Now);
    private DateOption? _selectedRecordedDate;
    private bool _syncingRecordedDate;
    private bool _filterShortAndShell;
    private int _selectedTabIndex;

    private DayTimeline? _currentDayTimeline;
    private WeekSummary? _currentWeekSummary;
    private UsageSession? _selectedSession;

    private string _searchKeyword = "";
    private bool _newestFirst = true;

    private string _card1Title = "当日总活跃";
    private string _card1Value = "0秒";
    private string _card1Sub = "暂无记录";
    private string _card2Title = "最长连续使用";
    private string _card2Value = "0秒";
    private string _card2Sub = "单次最长时段";
    private string _card3Title = "活跃时段数";
    private string _card3Value = "0 段";
    private string _card3Sub = "共 0 条切片";

    private string _dateRangeDisplay = "";
    private bool _isCurrentWeek = true;
    private string _weekChartTitle = "本周 7 天使用对比";
    private bool _hasData;
    private bool _databaseHasAnyData;
    private string _emptyStateTitle = "当日暂无活跃记录";
    private string _emptyStateHint = "";
    private string _detailCountSummary = "";
    private string _lastRefreshedText = "";
    private string _ledgerStatus = "";
    private bool _ledgerPanelVisible;
    private bool _canSync;
    private bool _hasVault;

    public MainViewModel(string? dbPath = null)
    {
        _settings = SettingsStore.Load();
        _filterShortAndShell = _settings.HideSystemShell || _settings.MinSliceDurationMs > 0;
        _dbPath = System.IO.Path.GetFullPath(dbPath ?? AppPaths.GetDatabasePath());
        _database = new ScreenTimeDatabase(_dbPath);
        _uiContext = SynchronizationContext.Current;
        DataDirectoryPath = AppPaths.GetDataDirectory();

        SelectDayViewCommand = new RelayCommand(() => IsDayView = true);
        SelectWeekViewCommand = new RelayCommand(() =>
        {
            IsDayView = false;
            SelectedTabIndex = 1;
        });
        PrevPeriodCommand = new RelayCommand(GoPrevPeriod);
        NextPeriodCommand = new RelayCommand(GoNextPeriod);
        GoTodayCommand = new RelayCommand(GoToday);
        RefreshCommand = new RelayCommand(() => LoadAll(refreshSettings: true));
        ClearSessionFilterCommand = new RelayCommand(() => SelectedSession = null);
        SelectSessionCommand = new RelayCommand<UsageSession>(OnSelectSession);
        SelectWeekDayCommand = new RelayCommand<DateOnly>(OnSelectWeekDay);
        ToggleSortOrderCommand = new RelayCommand(() => NewestFirst = !NewestFirst);
        SwitchToDayForDetailsCommand = new RelayCommand(() =>
        {
            IsDayView = true;
            SelectedTabIndex = 0;
        });
        CopyTextCommand = new RelayCommand<string>(CopyToClipboard);
        ToggleLedgerCommand = new RelayCommand(() =>
        {
            LedgerPanelVisible = !LedgerPanelVisible;
            if (LedgerPanelVisible) RefreshVaultStatus(SettingsStore.Load().DiaryVaultPath);
        });
        RefreshLedgerCommand = new RelayCommand(RefreshRecentLedgers);
        UnbindCommand = new RelayCommand(() => BindVault(""));

        LoadAll(refreshSettings: false);
    }

    public SharedVaultConfig Config { get; private set; } = null!;
    public IReadOnlyList<RuleRow> RuleRows => Config.Rules.Select(rule =>
    {
        var category = Config.CategoryFor(rule);
        return new RuleRow(rule, SharedVaultConfig.IsBindableItem(rule.ItemName) ? category?.Name ?? "未归类" : "失效 · 请改绑",
            ColorPalette.CategoryBrush(Config, category, rule.ProcessName));
    }).ToArray();

    public bool HasInvalidRules => Config.Rules.Any(r => !SharedVaultConfig.IsBindableItem(r.ItemName));
    public bool CanRefreshLedger => VaultLedgerSync.ValidateRoot(_settings.DiaryVaultPath) == VaultStatus.Ready;
    public bool CanUploadRules => CanRefreshLedger && Config.HasPendingChanges;

    public string DictionaryStatus => $"{Config.DictionarySource} · {Config.Categories.Count} 个分类 / " +
        $"{Config.Categories.Sum(c => c.Keywords.Length)} 个事项关键词 · {Config.BindingStatus}";

    private void LoadConfig(bool retry = false)
    {
        Config = SharedVaultConfig.Load(_settings.DiaryVaultPath);
        if (retry && Config.RetryOnRefresh && CanRefreshLedger && Config.HasPendingChanges)
        {
            try { Config.SaveRules(Config.Rules); }
            catch (Exception e) when (e is System.IO.IOException or UnauthorizedAccessException or
                System.Text.Json.JsonException or InvalidOperationException or FormatException or ArgumentException)
            {
                // 失败保留本机意图，在绑定面板显示状态，不阻止底账刷新。
            }
        }
        OnPropertyChanged(nameof(HasInvalidRules));
        OnPropertyChanged(nameof(Config));
        OnPropertyChanged(nameof(RuleRows));
        OnPropertyChanged(nameof(DictionaryStatus));
        OnPropertyChanged(nameof(CanUploadRules));
    }

    public void SaveRules(IEnumerable<PcRule> rules, CategoryPatch? categoryEdit = null)
    {
        if (SettingsStore.Load().DiaryVaultPath != _settings.DiaryVaultPath)
            throw new System.IO.IOException("仓库绑定已更改，请先刷新。");
        try { Config.SaveRules(rules, categoryEdit); }
        catch
        {
            LoadConfig();
            LoadCurrentPeriod();
            throw;
        }
        Interlocked.Increment(ref _ledgerVersion);
        RefreshVaultStatus(_settings.DiaryVaultPath);
        LoadConfig();
        LoadCurrentPeriod();
        if (CanRefreshLedger)
        {
            RefreshRecentLedgers();
            var today = DateOnly.FromDateTime(DateTime.Now);
            if (SelectedDate < today.AddDays(-6) || SelectedDate > today)
            {
                try { VaultLedgerSync.SyncBoundDay(_database, _settings.DiaryVaultPath, SelectedDate); }
                catch (Exception ex) when (ex is System.IO.IOException or UnauthorizedAccessException or Microsoft.Data.Sqlite.SqliteException) { }
            }
        }
    }

    public string DataDirectoryPath { get; }

    public ObservableCollection<DateOption> RecordedDates { get; } = [];
    public ObservableCollection<AppRankingItem> AppRankings { get; } = [];
    public ObservableCollection<DetailFlowGroupItem> DetailFlowGroups { get; } = [];
    public ObservableCollection<TimelineSliceItem> DetailSlices { get; } = [];

    public ICommand SelectDayViewCommand { get; }
    public ICommand SelectWeekViewCommand { get; }
    public ICommand PrevPeriodCommand { get; }
    public ICommand NextPeriodCommand { get; }
    public ICommand GoTodayCommand { get; }
    public ICommand RefreshCommand { get; }
    public ICommand ClearSessionFilterCommand { get; }
    public ICommand SelectSessionCommand { get; }
    public ICommand SelectWeekDayCommand { get; }
    public ICommand ToggleSortOrderCommand { get; }
    public ICommand SwitchToDayForDetailsCommand { get; }
    public ICommand CopyTextCommand { get; }
    public ICommand ToggleLedgerCommand { get; }
    public ICommand RefreshLedgerCommand { get; }
    public ICommand UnbindCommand { get; }

    public bool IsCollectorRunning
    {
        get => _isCollectorRunning;
        private set
        {
            if (SetProperty(ref _isCollectorRunning, value))
                OnPropertyChanged(nameof(CollectorStatusText));
        }
    }

    public string CollectorStatusText => IsCollectorRunning ? "采集中" : "采集器未运行";

    public bool IsDayView
    {
        get => _isDayView;
        set
        {
            if (SetProperty(ref _isDayView, value))
            {
                SelectedTabIndex = value ? 0 : 1;
                OnPropertyChanged(nameof(IsWeekView));
                OnPropertyChanged(nameof(TodayButtonText));
                OnPropertyChanged(nameof(ShowDayDetailContent));
                OnPropertyChanged(nameof(ShowWeekDetailPlaceholder));
                SelectedSession = null;
                LoadCurrentPeriod();
            }
        }
    }

    public bool IsWeekView => !IsDayView;

    public string TodayButtonText => IsDayView ? "今天" : "本周";

    public DateOnly SelectedDate
    {
        get => _selectedDate;
        set
        {
            if (SetProperty(ref _selectedDate, value))
            {
                SyncRecordedDateSelection();
                SelectedSession = null;
                LoadCurrentPeriod();
            }
        }
    }

    public DateOption? SelectedRecordedDate
    {
        get => _selectedRecordedDate;
        set
        {
            if (SetProperty(ref _selectedRecordedDate, value) && !_syncingRecordedDate && value is not null)
            {
                if (value.Date != _selectedDate)
                {
                    _selectedDate = value.Date;
                    OnPropertyChanged(nameof(SelectedDate));
                    SelectedSession = null;
                    LoadCurrentPeriod();
                }
            }
        }
    }

    public bool FilterShortAndShell
    {
        get => _filterShortAndShell;
        set
        {
            if (SetProperty(ref _filterShortAndShell, value))
            {
                SelectedSession = null;
                LoadCurrentPeriod();
            }
        }
    }

    public int SelectedTabIndex
    {
        get => _selectedTabIndex;
        set
        {
            if (SetProperty(ref _selectedTabIndex, value))
            {
                OnPropertyChanged(nameof(IsBindingTab));
                OnPropertyChanged(nameof(ShowEmptyState));
                OnPropertyChanged(nameof(IsRankingTab));
                OnPropertyChanged(nameof(IsDetailTab));
                OnPropertyChanged(nameof(ShowDayDetailContent));
                OnPropertyChanged(nameof(ShowWeekDetailPlaceholder));
            }
        }
    }

    public bool IsBindingTab => SelectedTabIndex == 2;
    public bool IsDetailTab => SelectedTabIndex == 0;
    public bool IsRankingTab => SelectedTabIndex == 1;
    public bool ShowDayDetailContent => IsDetailTab && IsDayView;
    public bool ShowWeekDetailPlaceholder => IsDetailTab && IsWeekView;

    public DayTimeline? CurrentDayTimeline
    {
        get => _currentDayTimeline;
        private set => SetProperty(ref _currentDayTimeline, value);
    }

    public WeekSummary? CurrentWeekSummary
    {
        get => _currentWeekSummary;
        private set => SetProperty(ref _currentWeekSummary, value);
    }

    public UsageSession? SelectedSession
    {
        get => _selectedSession;
        set
        {
            if (SetProperty(ref _selectedSession, value))
            {
                OnPropertyChanged(nameof(HasSessionFilter));
                OnPropertyChanged(nameof(SessionFilterSummary));
                RebuildDetailSlices();
            }
        }
    }

    public bool HasSessionFilter => SelectedSession is not null;

    public string SessionFilterSummary
    {
        get
        {
            if (SelectedSession is null) return "";
            var start = DateTimeOffset.FromUnixTimeMilliseconds(SelectedSession.StartMs).ToLocalTime();
            var end = DateTimeOffset.FromUnixTimeMilliseconds(SelectedSession.EndMs).ToLocalTime();
            long activeMs = SelectedSession.Slices.Sum(s => s.DurationMs);
            return $"时段筛选：{start:HH:mm:ss} – {end:HH:mm:ss}（活跃 {TimelineAggregator.FormatDuration(activeMs)}）";
        }
    }

    public string SearchKeyword
    {
        get => _searchKeyword;
        set
        {
            if (SetProperty(ref _searchKeyword, value))
                RebuildDetailSlices();
        }
    }

    public bool NewestFirst
    {
        get => _newestFirst;
        set
        {
            if (SetProperty(ref _newestFirst, value))
            {
                OnPropertyChanged(nameof(SortOrderText));
                RebuildDetailSlices();
            }
        }
    }

    public string SortOrderText => NewestFirst ? "最新在前" : "时间正序";

    public string DateRangeDisplay
    {
        get => _dateRangeDisplay;
        private set => SetProperty(ref _dateRangeDisplay, value);
    }

    public bool IsCurrentWeek
    {
        get => _isCurrentWeek;
        private set => SetProperty(ref _isCurrentWeek, value);
    }

    public string WeekChartTitle
    {
        get => _weekChartTitle;
        private set => SetProperty(ref _weekChartTitle, value);
    }

    public string Card1Title { get => _card1Title; private set => SetProperty(ref _card1Title, value); }
    public string Card1Value { get => _card1Value; private set => SetProperty(ref _card1Value, value); }
    public string Card1Sub { get => _card1Sub; private set => SetProperty(ref _card1Sub, value); }

    public string Card2Title { get => _card2Title; private set => SetProperty(ref _card2Title, value); }
    public string Card2Value { get => _card2Value; private set => SetProperty(ref _card2Value, value); }
    public string Card2Sub { get => _card2Sub; private set => SetProperty(ref _card2Sub, value); }

    public string Card3Title { get => _card3Title; private set => SetProperty(ref _card3Title, value); }
    public string Card3Value { get => _card3Value; private set => SetProperty(ref _card3Value, value); }
    public string Card3Sub { get => _card3Sub; private set => SetProperty(ref _card3Sub, value); }

    public bool HasData
    {
        get => _hasData;
        private set
        {
            if (SetProperty(ref _hasData, value))
                OnPropertyChanged(nameof(ShowEmptyState));
        }
    }

    public bool ShowEmptyState => !HasData && !IsBindingTab;

    public bool DatabaseHasAnyData
    {
        get => _databaseHasAnyData;
        private set => SetProperty(ref _databaseHasAnyData, value);
    }

    public string EmptyStateTitle { get => _emptyStateTitle; private set => SetProperty(ref _emptyStateTitle, value); }
    public string EmptyStateHint { get => _emptyStateHint; private set => SetProperty(ref _emptyStateHint, value); }
    public string DetailCountSummary { get => _detailCountSummary; private set => SetProperty(ref _detailCountSummary, value); }
    public string LastRefreshedText { get => _lastRefreshedText; private set => SetProperty(ref _lastRefreshedText, value); }

    public string LedgerStatus { get => _ledgerStatus; private set => SetProperty(ref _ledgerStatus, value); }
    public bool LedgerPanelVisible { get => _ledgerPanelVisible; private set => SetProperty(ref _ledgerPanelVisible, value); }
    public bool CanSync { get => _canSync; private set => SetProperty(ref _canSync, value); }
    public bool HasVault { get => _hasVault; private set => SetProperty(ref _hasVault, value); }

    private void RefreshVaultStatus(string path)
    {
        if (_statusRoot != path)
        {
            _statusRoot = path;
            _ledgerErrors.Clear();
        }
        var status = VaultLedgerSync.ValidateRoot(path);
        var today = DateOnly.FromDateTime(DateTime.Today);
        if (VaultLedgerSync.Inspect(path, today, out var written) != VaultStatus.Ready && status == VaultStatus.Ready)
            _ledgerErrors[today] = "底账路径冲突，请检查目标文件或目录";
        OnPropertyChanged(nameof(CanRefreshLedger));
        OnPropertyChanged(nameof(CanUploadRules));
        HasVault = status != VaultStatus.Unbound;
        CanSync = status == VaultStatus.Ready && _ledgerErrors.Count == 0;
        if (HasVault && !CanSync) LedgerPanelVisible = true;
        LedgerStatus = status switch
        {
            VaultStatus.Unbound => "未绑定 · 请选择含 .obsidian 或 .obsidian-mobile 的仓库根目录",
            VaultStatus.RebindRequired => $"同步已暂停，请重新绑定仓库根目录 · {path}",
            _ when _ledgerErrors.Count > 0 => "底账同步失败 · " +
                string.Join(" · ", _ledgerErrors.Select(e => $"{e.Key:yyyy-MM-dd} {e.Value}")),
            _ when written.HasValue => $"今日底账写入时间 {written:HH:mm:ss} · {path}",
            _ => $"已绑定，今日尚无底账 · {path}"
        };
    }

    public void BindVault(string path)
    {
        try
        {
            var settings = SettingsStore.Load();
            if (path.Length != 0 && VaultLedgerSync.ValidateRoot(path) != VaultStatus.Ready)
            {
                Interlocked.Increment(ref _ledgerVersion);
                RefreshVaultStatus(settings.DiaryVaultPath);
                LedgerStatus = "所选目录无效，绑定未更改 · " + LedgerStatus;
                return;
            }
            settings.DiaryVaultPath = path;
            SettingsStore.Save(settings);
            LoadAll(true);
        }
        catch (Exception error) when (error is System.IO.IOException or UnauthorizedAccessException)
        {
            Interlocked.Increment(ref _ledgerVersion);
            LedgerStatus = $"绑定未保存 · {error.Message}";
        }
    }

    private void RefreshRecentLedgers()
    {
        Interlocked.Increment(ref _ledgerVersion);
        string root;
        try { root = SettingsStore.Load().DiaryVaultPath; }
        catch (Exception error) when (error is System.IO.IOException or UnauthorizedAccessException)
        {
            LedgerStatus = $"读取绑定失败 · {error.Message}";
            CanSync = false;
            return;
        }
        RefreshVaultStatus(root);
        if (VaultLedgerSync.ValidateRoot(root) != VaultStatus.Ready) return;
        var batch = SyncRecent(_database, root, 7, _bindingCts.Token);
        ShowSyncResult(root, batch);
        if (CanSync)
            LedgerStatus = $"近 7 天已刷新 {batch.Written} 天，跳过 {7 - batch.Written} 个空日 · {root}";
    }

    private sealed record SyncBatch(int Written, Dictionary<DateOnly, string?> Results);

    private static SyncBatch SyncRecent(ScreenTimeDatabase db, string root, int count, CancellationToken token)
    {
        int written = 0;
        var results = new Dictionary<DateOnly, string?>();
        var today = DateOnly.FromDateTime(DateTime.Now);
        for (int i = 0; i < count && !token.IsCancellationRequested; i++)
        {
            var date = today.AddDays(-i);
            try
            {
                var result = VaultLedgerSync.SyncBoundDay(db, root, date, token);
                if (result == LedgerResult.Unbound) break;
                if (result == LedgerResult.Written) written++;
                results[date] = result == LedgerResult.RebindRequired ? "底账路径冲突，请检查目标文件或目录" : null;
            }
            catch (Exception ex) when (ex is System.IO.IOException or UnauthorizedAccessException or Microsoft.Data.Sqlite.SqliteException)
            {
                results[date] = ex.Message;
            }
            if (results[date] != null && VaultLedgerSync.ValidateRoot(root) != VaultStatus.Ready) break;
        }
        return new(written, results);
    }

    private void ShowSyncResult(string root, SyncBatch batch)
    {
        foreach (var (date, error) in batch.Results)
        {
            if (error == null) _ledgerErrors.Remove(date);
            else _ledgerErrors[date] = error;
        }
        RefreshVaultStatus(root);
    }

    public void RefreshCollectorStatus()
    {
        IsCollectorRunning = CollectorStatusChecker.IsCollectorRunning();
    }

    public void LoadAll(bool refreshSettings)
    {
        if (refreshSettings)
        {
            var fresh = SettingsStore.Load();
            // 配置有变化时同步开关，普通刷新保留手动取消过滤的选择。
            if (fresh.HideSystemShell != _settings.HideSystemShell || fresh.MinSliceDurationMs != _settings.MinSliceDurationMs)
                SetProperty(ref _filterShortAndShell, fresh.HideSystemShell || fresh.MinSliceDurationMs > 0,
                    nameof(FilterShortAndShell));
            if (fresh.DiaryVaultPath != _settings.DiaryVaultPath)
            {
                lock (_bgSyncLock)
                {
                    _pendingBgSync = null;
                    _bindingCts.Cancel();
                    _bindingCts.Dispose();
                    _bindingCts = new();
                }
            }
            _settings = fresh;
            _iconCache.Clear();
        }

        long syncVersion = Interlocked.Increment(ref _ledgerVersion);
        RefreshVaultStatus(_settings.DiaryVaultPath);
        LoadConfig(retry: true);
        RefreshCollectorStatus();
        LoadRecordedDates();
        LoadCurrentPeriod();
        LastRefreshedText = $"已更新 {DateTime.Now:HH:mm:ss}";
        if (CanRefreshLedger)
            ScheduleBackgroundRecentSync(_settings.DiaryVaultPath, syncVersion);
    }

    public Task WaitForBackgroundSyncAsync()
    {
        lock (_bgSyncLock)
            return _activeBgSyncTask;
    }

    private void ScheduleBackgroundRecentSync(string root, long version)
    {
        if (_disposed || VaultLedgerSync.ValidateRoot(root) != VaultStatus.Ready) return;
        lock (_bgSyncLock)
        {
            if (_disposed) return;
            _pendingBgSync = new BgSyncRequest(root, version, _bindingCts.Token);
            if (!_bgSyncRunning)
            {
                _bgSyncRunning = true;
                _activeBgSyncTask = Task.Run(() => RunBackgroundSyncLoopAsync(_disposeCts.Token));
            }
        }
    }

    private async Task RunBackgroundSyncLoopAsync(CancellationToken ct)
    {
        try
        {
            while (true)
            {
                BgSyncRequest? req;
                lock (_bgSyncLock)
                {
                    if (ct.IsCancellationRequested || _pendingBgSync is null)
                    {
                        _bgSyncRunning = false;
                        return;
                    }
                    req = _pendingBgSync;
                    _pendingBgSync = null;
                }

                bool entered = false;
                try
                {
                    await _bgSyncGate.WaitAsync(ct).ConfigureAwait(false);
                    entered = true;
                    if (ct.IsCancellationRequested) return;
                    if (Interlocked.Read(ref _ledgerVersion) != req.Version) continue;
                    if (req.Binding.IsCancellationRequested) continue;
                    SyncBatch batch;
                    using (var bgDb = new ScreenTimeDatabase(_dbPath))
                        batch = SyncRecent(bgDb, req.Root, 2, req.Binding);

                    if (req.Binding.IsCancellationRequested || Interlocked.Read(ref _ledgerVersion) != req.Version) continue;
                    await PostToUiAsync(() =>
                    {
                        if (_disposed || req.Binding.IsCancellationRequested || Interlocked.Read(ref _ledgerVersion) != req.Version) return;
                        ShowSyncResult(req.Root, batch);
                    }, ct).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    return;
                }
                catch (Exception ex) when (ex is System.IO.IOException or UnauthorizedAccessException or Microsoft.Data.Sqlite.SqliteException)
                {
                    // 后台静默同步不弹窗，异常忽略留待下次刷新。
                }
                finally
                {
                    if (entered)
                    {
                        try { _bgSyncGate.Release(); }
                        catch (ObjectDisposedException) { }
                    }
                }
            }
        }
        finally
        {
            lock (_bgSyncLock)
            {
                _bgSyncRunning = false;
            }
        }
    }

    private Task PostToUiAsync(Action action, CancellationToken ct)
    {
        if (_disposed || ct.IsCancellationRequested) return Task.CompletedTask;
        if (_uiContext is not null)
        {
            var tcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            _uiContext.Post(_ =>
            {
                try
                {
                    action();
                    tcs.TrySetResult();
                }
                catch (Exception ex)
                {
                    tcs.TrySetException(ex);
                }
            }, null);
            return tcs.Task.WaitAsync(ct);
        }
        var dispatcher = Application.Current?.Dispatcher;
        if (dispatcher is not null && !dispatcher.HasShutdownStarted && !dispatcher.HasShutdownFinished && dispatcher.Thread.IsAlive)
        {
            return dispatcher.InvokeAsync(action).Task.WaitAsync(ct);
        }
        action();
        return Task.CompletedTask;
    }

    private void LoadRecordedDates()
    {
        var dates = _database.GetRecordedDates();
        DatabaseHasAnyData = dates.Count > 0 || _database.GetSliceCount() > 0;

        RecordedDates.Clear();
        var today = DateOnly.FromDateTime(DateTime.Now);
        foreach (var date in dates)
        {
            string suffix = date == today ? " · 今天" : $" ({WeekdayShortNames[(int)date.DayOfWeek]})";
            RecordedDates.Add(new DateOption(date, $"{date:yyyy-MM-dd}{suffix}"));
        }

        SyncRecordedDateSelection();
    }

    private void SyncRecordedDateSelection()
    {
        _syncingRecordedDate = true;
        try
        {
            SelectedRecordedDate = RecordedDates.FirstOrDefault(d => d.Date == _selectedDate);
        }
        finally
        {
            _syncingRecordedDate = false;
        }
    }

    private QueryFilter BuildQueryFilter() => FilterShortAndShell
        ? new QueryFilter(Math.Max(0, _settings.MinSliceDurationMs), _settings.HideSystemShell, Math.Max(1_000, _settings.SessionMergeGapMs))
        : new QueryFilter(0, false, Math.Max(1_000, _settings.SessionMergeGapMs));

    private void LoadCurrentPeriod()
    {
        _metadata = _database.GetAllAppMetadata();
        var filter = BuildQueryFilter();
        var zone = TimeZoneInfo.Local;

        if (IsDayView)
        {
            long startMs = GetLocalDayStartMs(SelectedDate, zone);
            long endMs = GetLocalDayStartMs(SelectedDate.AddDays(1), zone);
            var rawSlices = _database.QuerySlicesInRange(startMs, endMs);
            var timeline = TimelineAggregator.BuildDayTimeline(SelectedDate, rawSlices, _metadata, filter, zone);

            CurrentDayTimeline = timeline;
            CurrentWeekSummary = null;

            UpdateDayHeaderAndCards(timeline);
            RebuildAppRankings(timeline.AppRankings, timeline.TotalActiveMs);
            if (SelectedSession is { } previous)
            {
                SelectedSession = timeline.Sessions.FirstOrDefault(s => s.StartMs == previous.StartMs)
                    ?? timeline.Sessions.Where(s => s.StartMs < previous.EndMs && s.EndMs > previous.StartMs)
                        .MaxBy(s => Math.Min(s.EndMs, previous.EndMs) - Math.Max(s.StartMs, previous.StartMs));
            }
            else RebuildDetailSlices();
            UpdateEmptyState(timeline.TotalActiveMs > 0);
        }
        else
        {
            var monday = SelectedDate.AddDays(-(((int)SelectedDate.DayOfWeek + 6) % 7));
            long weekStartMs = GetLocalDayStartMs(monday, zone);
            long weekEndMs = GetLocalDayStartMs(monday.AddDays(7), zone);
            var weekSlices = _database.QuerySlicesInRange(weekStartMs, weekEndMs);

            var summary = TimelineAggregator.BuildWeekSummary(
                SelectedDate,
                day =>
                {
                    long dStart = GetLocalDayStartMs(day, zone);
                    long dEnd = GetLocalDayStartMs(day.AddDays(1), zone);
                    return weekSlices.Where(s => s.StartMs < dEnd && s.EndMs > dStart).ToArray();
                },
                _metadata,
                filter,
                zone);

            CurrentWeekSummary = summary;
            CurrentDayTimeline = null;

            UpdateWeekHeaderAndCards(summary);
            RebuildAppRankings(summary.AppRankings, summary.TotalActiveMs);
            DetailFlowGroups.Clear();
            DetailSlices.Clear();
            DetailCountSummary = "";
            UpdateEmptyState(summary.TotalActiveMs > 0);
        }
    }

    private void UpdateDayHeaderAndCards(DayTimeline timeline)
    {
        var today = DateOnly.FromDateTime(DateTime.Now);
        string weekday = WeekdayShortNames[(int)SelectedDate.DayOfWeek];
        DateRangeDisplay = SelectedDate == today
            ? $"今天 · {SelectedDate:yyyy年M月d日} {weekday}"
            : $"{SelectedDate:yyyy年M月d日} {weekday}";

        Card1Title = "当日总活跃";
        Card1Value = TimelineAggregator.FormatDuration(timeline.TotalActiveMs);
        Card1Sub = timeline.AppRankings.Count > 0
            ? $"覆盖 {timeline.AppRankings.Count} 个应用"
            : "当日无有效活跃";

        Card2Title = "单次最长连续";
        Card2Value = TimelineAggregator.FormatDuration(timeline.LongestSessionMs);
        Card2Sub = timeline.SessionCount > 0 ? "最长单段持续跨度" : "暂无连续时段";

        Card3Title = "活跃时段数";
        Card3Value = $"{timeline.SessionCount} 段";
        Card3Sub = $"共 {timeline.Slices.Count} 条前台切片";
    }

    private void UpdateWeekHeaderAndCards(WeekSummary summary)
    {
        var sunday = summary.Monday.AddDays(6);
        var today = DateOnly.FromDateTime(DateTime.Now);
        var thisMonday = today.AddDays(-(((int)today.DayOfWeek + 6) % 7));
        bool isCurrentWeek = summary.Monday == thisMonday;
        IsCurrentWeek = isCurrentWeek;
        WeekChartTitle = isCurrentWeek ? "本周 7 天使用对比" : "7 天使用对比";

        string tag = isCurrentWeek ? " · 本周" : "";
        DateRangeDisplay = $"{summary.Monday:M月d日} – {sunday:M月d日}{tag}";

        int activeDays = summary.Days.Count(d => d.TotalActiveMs > 0);
        long dailyAvg = summary.TotalActiveMs / 7;
        long activeAvg = activeDays > 0 ? summary.TotalActiveMs / activeDays : 0;

        Card1Title = isCurrentWeek ? "本周总活跃" : "当周总活跃";
        Card1Value = TimelineAggregator.FormatDuration(summary.TotalActiveMs);
        Card1Sub = $"{activeDays} / 7 天有活跃记录";

        Card2Title = "日均活跃时长";
        Card2Value = TimelineAggregator.FormatDuration(dailyAvg);
        Card2Sub = activeDays > 0
            ? $"有记录日均 {TimelineAggregator.FormatShortDuration(activeAvg)}"
            : "按 7 天平均计算";

        var peakDay = summary.Days
            .Select((d, idx) => (Day: d, Index: idx))
            .OrderByDescending(x => x.Day.TotalActiveMs)
            .FirstOrDefault();

        Card3Title = "最活跃日";
        if (peakDay.Day is not null && peakDay.Day.TotalActiveMs > 0)
        {
            var peakDate = summary.Monday.AddDays(peakDay.Index);
            Card3Value = $"{WeekdayShortNames[(int)peakDate.DayOfWeek]} · {peakDate:MM/dd}";
            Card3Sub = TimelineAggregator.FormatDuration(peakDay.Day.TotalActiveMs);
        }
        else
        {
            Card3Value = "暂无";
            Card3Sub = isCurrentWeek ? "本周无活跃记录" : "当周无活跃记录";
        }
    }

    private void RebuildAppRankings(IReadOnlyList<AppUsageStat> stats, long totalActiveMs)
    {
        var expanded = AppRankings.Where(a => a.IsExpanded).Select(a => a.ProcessName).ToHashSet();
        AppRankings.Clear();
        double denom = Math.Max(1, totalActiveMs);

        foreach (var stat in stats)
        {
            bool browser = BrowserWindowNormalizer.IsBrowserProcess(stat.ProcessName);
            var appRule = Config.MatchTarget(stat.ProcessName);
            var accent = ColorPalette.CategoryBrush(Config, Config.CategoryFor(appRule, stat.DisplayName), stat.ProcessName);
            var softBg = ColorPalette.GetSoftBrush(stat.ProcessName);
            double share = Math.Clamp(stat.TotalDurationMs / denom, 0.0, 1.0);
            string displayName = string.IsNullOrWhiteSpace(stat.DisplayName) ? stat.ProcessName : stat.DisplayName;

            var titles = stat.TitleBreakdown.Select(t =>
            {
                string pct = $"{t.Ratio * 100:0.0}%";
                string dur = TimelineAggregator.FormatDuration(t.TotalDurationMs);
                var site = browser ? t.WindowTitle : null;
                var window = browser ? null : t.WindowTitle;
                var rule = Config.MatchTarget(stat.ProcessName, site, window);
                return new TitleBreakdownItem
                {
                    Target = new(stat.ProcessName, site, window, rule?.ItemName),
                    WindowTitle = t.WindowTitle,
                    DurationText = dur,
                    PercentText = pct,
                    Ratio = Math.Clamp(t.Ratio, 0.0, 1.0),
                    SwitchCount = t.SwitchCount,
                    SwitchCountText = $"{t.SwitchCount} 次切换",
                    AccentBrush = ColorPalette.CategoryBrush(Config, Config.CategoryFor(rule, displayName), stat.ProcessName),
                    CopyLineText = $"{displayName} | {t.WindowTitle} | {dur} ({pct})"
                };
            }).ToArray();

            string sessionInfo = stat.FilteredShortCount > 0
                ? $"{stat.SessionCount} 次会话 · 已过滤 {stat.FilteredShortCount} 次短切"
                : $"{stat.SessionCount} 次会话";

            AppRankings.Add(new AppRankingItem
            {
                Target = new(stat.ProcessName, null, null, appRule?.ItemName),
                IsExpanded = expanded.Contains(stat.ProcessName),
                ProcessName = stat.ProcessName,
                DisplayName = displayName,
                IconImage = _iconCache.Load(stat.IconPath),
                Initials = ExtractInitial(displayName, stat.ProcessName),
                AccentBrush = accent,
                SoftBgBrush = softBg,
                TotalDurationMs = stat.TotalDurationMs,
                DurationText = TimelineAggregator.FormatDuration(stat.TotalDurationMs),
                ShareRatio = share,
                SharePercentText = $"{share * 100:0.0}%",
                SessionInfoText = sessionInfo,
                TitleSummaryText = browser ? $"{titles.Length} 个站点" : $"{titles.Length} 个窗口标题",
                TitleBreakdown = titles
            });
        }
    }

    private void RebuildDetailSlices()
    {
        var expanded = DetailFlowGroups.Where(g => g.IsExpanded).Select(g => g.StartMs).ToHashSet();
        DetailFlowGroups.Clear();
        DetailSlices.Clear();
        if (!IsDayView || CurrentDayTimeline is null)
        {
            DetailCountSummary = "";
            return;
        }

        IReadOnlyList<UsageSession> sourceSessions = SelectedSession is not null
            ? [SelectedSession]
            : CurrentDayTimeline.Sessions;

        var groups = DetailFlowBuilder.Build(sourceSessions, splitBrowserSites: true);
        string keyword = SearchKeyword.Trim();
        IEnumerable<DetailFlowGroup> orderedGroups = NewestFirst
            ? groups.OrderByDescending(g => g.StartMs)
            : groups.OrderBy(g => g.StartMs);

        long dayEndMs = CurrentDayTimeline.DayEndMs;
        int groupCount = 0;
        int sliceCount = 0;
        long totalMs = 0;

        foreach (var group in orderedGroups)
        {
            var matchedSlices = new List<TimelineSliceItem>();
            var appDurations = new Dictionary<string, (string DisplayName, long DurationMs)>(StringComparer.OrdinalIgnoreCase);
            var titleDurations = new Dictionary<string, long>(StringComparer.Ordinal);

            foreach (var slice in group.Slices)
            {
                string appName = _metadata.GetValueOrDefault(slice.ProcessName)?.DisplayName ?? slice.DisplayName;
                if (string.IsNullOrWhiteSpace(appName)) appName = slice.ProcessName;
                string title = TimelineAggregator.NormalizeTitle(slice.WindowTitle);
                var site = BrowserWindowNormalizer.IsBrowserProcess(slice.ProcessName)
                    ? BrowserWindowNormalizer.NormalizeSiteOrWindow(slice.ProcessName, title) : null;
                var rule = Config.MatchTarget(slice.ProcessName, site, title);
                var target = new BindingTarget(slice.ProcessName, site, title, rule?.ItemName);
                if (keyword.Length > 0 && site?.Contains(keyword, StringComparison.OrdinalIgnoreCase) != true
                    && rule?.ItemName.Contains(keyword, StringComparison.OrdinalIgnoreCase) != true && !appName.Contains(keyword, StringComparison.OrdinalIgnoreCase)
                    && !slice.ProcessName.Contains(keyword, StringComparison.OrdinalIgnoreCase)
                    && !title.Contains(keyword, StringComparison.OrdinalIgnoreCase)) continue;

                string startSec = FormatClock(slice.StartMs, dayEndMs, includeSeconds: true);
                string endSec = FormatClock(slice.EndMs, dayEndMs, includeSeconds: true);
                string range = $"{startSec} – {endSec}";
                string dur = TimelineAggregator.FormatDuration(slice.DurationMs);

                var item = new TimelineSliceItem
                {
                    Id = slice.Id,
                    Target = target,
                    ProcessName = slice.ProcessName,
                    DisplayName = appName,
                    WindowTitle = title,
                    StartMs = slice.StartMs,
                    EndMs = slice.EndMs,
                    DurationMs = slice.DurationMs,
                    TimeRangeText = range,
                    DurationText = dur,
                    AccentBrush = ColorPalette.CategoryBrush(Config, Config.CategoryFor(rule, appName), slice.ProcessName),
                    CopyLineText = $"{range}  [{dur}]  {appName} — {title}"
                };
                matchedSlices.Add(item);
                DetailSlices.Add(item);

                if (appDurations.TryGetValue(slice.ProcessName, out var existing))
                    appDurations[slice.ProcessName] = (existing.DisplayName, existing.DurationMs + slice.DurationMs);
                else
                    appDurations[slice.ProcessName] = (appName, slice.DurationMs);

                var summary = site ?? title;
                titleDurations[summary] = titleDurations.GetValueOrDefault(summary) + slice.DurationMs;
            }

            if (matchedSlices.Count == 0) continue;

            var topApps = appDurations
                .OrderByDescending(kv => kv.Value.DurationMs)
                .ThenBy(kv => kv.Key, StringComparer.Ordinal)
                .ToArray();
            string appSummary = string.Join(" · ", topApps.Take(3).Select(kv => kv.Value.DisplayName));
            if (topApps.Length > 3) appSummary += $" 等 {topApps.Length} 个应用";

            string titlePreview = "";
            if (topApps.Length == 1)
            {
                var topTitle = titleDurations
                    .OrderByDescending(kv => kv.Value)
                    .ThenBy(kv => kv.Key, StringComparer.Ordinal)
                    .First().Key;
                titlePreview = titleDurations.Count > 1
                    ? $"{topTitle} 等 {titleDurations.Count} 个{(matchedSlices[0].Target.Site == null ? "窗口" : "站点")}"
                    : topTitle;
            }

            long groupStart = keyword.Length > 0 ? matchedSlices[0].StartMs : group.StartMs;
            long groupEnd = keyword.Length > 0 ? matchedSlices[^1].EndMs : group.EndMs;
            long groupActiveMs = matchedSlices.Sum(s => s.DurationMs);
            string groupRange = $"{FormatClock(groupStart, dayEndMs, includeSeconds: false)} – {FormatClock(groupEnd, dayEndMs, includeSeconds: false)}";

            DetailFlowGroups.Add(new DetailFlowGroupItem
            {
                StartMs = groupStart,
                EndMs = groupEnd,
                ActiveDurationMs = groupActiveMs,
                TimeRangeText = groupRange,
                DurationText = TimelineAggregator.FormatDuration(groupActiveMs),
                AppSummaryText = appSummary,
                TitlePreviewText = titlePreview,
                SliceCountText = $"{matchedSlices.Count} 条",
                AccentBrush = matchedSlices.First(s => s.ProcessName == topApps[0].Key).AccentBrush,
                Target = topApps.Length == 1 && (matchedSlices[0].Target.Site == null || titleDurations.Count == 1)
                    ? matchedSlices[0].Target with
                    {
                        Item = matchedSlices.Select(s => s.Target.Item).Distinct().Count() == 1 ? matchedSlices[0].Target.Item : null
                    } : null,
                Slices = matchedSlices,
                IsExpanded = keyword.Length > 0 || expanded.Contains(groupStart)
            });

            groupCount++;
            sliceCount += matchedSlices.Count;
            totalMs += groupActiveMs;
        }

        DetailCountSummary = groupCount > 0
            ? $"共 {groupCount} 行 · {sliceCount} 条秒级明细 · 合计 {TimelineAggregator.FormatDuration(totalMs)}"
            : (keyword.Length > 0 ? "无匹配记录" : "暂无有效明细流水");
    }

    private static string FormatClock(long ms, long dayEndMs, bool includeSeconds)
    {
        if (ms == dayEndMs) return includeSeconds ? "24:00:00" : "24:00";
        var local = DateTimeOffset.FromUnixTimeMilliseconds(ms).ToLocalTime();
        return includeSeconds ? local.ToString("HH:mm:ss", CultureInfo.InvariantCulture) : local.ToString("HH:mm", CultureInfo.InvariantCulture);
    }

    private void UpdateEmptyState(bool hasData)
    {
        HasData = hasData;
        if (hasData) return;

        if (!DatabaseHasAnyData)
        {
            EmptyStateTitle = "本地数据库暂无屏幕时间记录";
            EmptyStateHint = IsCollectorRunning
                ? "采集器正在运行，切换窗口并停留数秒后点击右上角「刷新」即可查看记录。"
                : "采集器当前未运行，启动 PcScreenTime.Collector 后将自动按本地离线方式记录前台使用时长。";
        }
        else if (IsDayView)
        {
            EmptyStateTitle = $"{SelectedDate:yyyy-MM-dd} 暂无活跃记录";
            EmptyStateHint = FilterShortAndShell
                ? "该日没有满足当前过滤条件的活跃切片；可尝试取消勾选「过滤短切/系统壳」，或通过上方下拉框切换到有记录的日期。"
                : "可通过上方日期切换按钮或历史日期下拉框浏览其他有记录的日期。";
        }
        else
        {
            EmptyStateTitle = IsCurrentWeek ? "本周暂无活跃记录" : "当周暂无活跃记录";
            EmptyStateHint = "可切换上一周 / 下一周，或在上方历史日期下拉框中选择已有记录的日期。";
        }
    }

    private void GoPrevPeriod()
    {
        SelectedDate = IsDayView ? SelectedDate.AddDays(-1) : SelectedDate.AddDays(-7);
    }

    private void GoNextPeriod()
    {
        SelectedDate = IsDayView ? SelectedDate.AddDays(1) : SelectedDate.AddDays(7);
    }

    private void GoToday()
    {
        SelectedDate = DateOnly.FromDateTime(DateTime.Now);
    }

    private void OnSelectSession(UsageSession? session)
    {
        SelectedSession = session;
        if (session is not null && IsDayView)
        {
            SelectedTabIndex = 0;
        }
    }

    private void OnSelectWeekDay(DateOnly date)
    {
        if (date == default) return;
        _selectedDate = date;
        OnPropertyChanged(nameof(SelectedDate));
        SyncRecordedDateSelection();
        SelectedSession = null;
        SelectedTabIndex = 0;
        if (!IsDayView)
        {
            IsDayView = true;
        }
        else
        {
            LoadCurrentPeriod();
        }
    }

    private static void CopyToClipboard(string? text)
    {
        if (string.IsNullOrEmpty(text)) return;
        try
        {
            Clipboard.SetText(text);
        }
        catch
        {
            // Clipboard may be transiently locked by another process; ignore safely.
        }
    }

    private static string ExtractInitial(string displayName, string processName)
    {
        string source = string.IsNullOrWhiteSpace(displayName) ? processName : displayName.Trim();
        if (string.IsNullOrEmpty(source)) return "?";
        return char.ToUpperInvariant(source[0]).ToString(CultureInfo.InvariantCulture);
    }

    public static long GetLocalDayStartMs(DateOnly date, TimeZoneInfo? zone = null) =>
        TimelineAggregator.DayStart(date, zone ?? TimeZoneInfo.Local);

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        Interlocked.Increment(ref _ledgerVersion);
        Task pendingTask;
        lock (_bgSyncLock)
        {
            _pendingBgSync = null;
            _bindingCts.Cancel();
            _bindingCts.Dispose();
            pendingTask = _activeBgSyncTask;
        }
        try { _disposeCts.Cancel(); } catch (ObjectDisposedException) { }
        bool completed = false;
        try { completed = pendingTask.Wait(TimeSpan.FromSeconds(5)); }
        catch (AggregateException) { completed = true; }
        catch (OperationCanceledException) { completed = true; }
        if (completed)
        {
            _disposeCts.Dispose();
            _bgSyncGate.Dispose();
        }
        _iconCache.Clear();
        _database.Dispose();
    }
}
