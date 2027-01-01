using System.IO;
using System.Text;
using System.Windows;
using PcScreenTime.Core.Config;
using PcScreenTime.Core.Engine;
using PcScreenTime.Core.Storage;
using PcScreenTime.Viewer.ViewModels;

namespace PcScreenTime.Viewer;

public partial class App : Application
{
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        if (e.Args.Any(arg => string.Equals(arg, "--smoke", StringComparison.OrdinalIgnoreCase)))
        {
            RunSmokeVerification();
            return;
        }

        ShutdownMode = ShutdownMode.OnMainWindowClose;
        Services.CollectorStatusChecker.TryEnsureCollectorRunning();
        var viewModel = new MainViewModel();
        var window = new MainWindow(viewModel);
        MainWindow = window;
        window.Show();
    }

    private void RunSmokeVerification()
    {
        ShutdownMode = ShutdownMode.OnExplicitShutdown;
        string logPath = Path.Combine(AppPaths.GetLogsDirectory(), "viewer-smoke.log");
        var report = new StringBuilder();
        report.Append($"timestamp={DateTimeOffset.Now:O}\n");
        report.Append($"data_dir={AppPaths.GetDataDirectory()}\n");
        report.Append($"db_path={AppPaths.GetDatabasePath()}\n");

        MainViewModel? viewModel = null;
        string? samplePath = null;
        try
        {
            if (!string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("PCSCREENTIME_DATA_DIR")) &&
                !File.Exists(AppPaths.GetDatabasePath()))
            {
                samplePath = Path.Combine(AppPaths.GetDataDirectory(), Path.GetRandomFileName());
                using var sample = new ScreenTimeDatabase(samplePath);
                var t = MainViewModel.GetLocalDayStartMs(DateOnly.FromDateTime(DateTime.Today)) + 3600000;
                sample.InsertSlice(new(0, "msedge", "Edge", "", "示例一_哔哩哔哩_bilibili", t, t + 900000));
                sample.InsertSlice(new(0, "msedge", "Edge", "", "示例二 - bilibili", t + 900000, t + 1800000));
                sample.InsertSlice(new(0, "editor", "编辑器", "", "草稿", t + 1800000, t + 2400000));
                report.Append("sample_data=true\n");
            }
            viewModel = new MainViewModel(samplePath);

            // If today has no slices yet, also verify on the latest recorded date so data bindings run with real rows.
            if (viewModel.CurrentDayTimeline is { TotalActiveMs: 0 } && viewModel.RecordedDates.Count > 0)
            {
                viewModel.SelectedDate = viewModel.RecordedDates[0].Date;
            }

            var window = new MainWindow(viewModel);
            var root = window.Content as FrameworkElement
                ?? throw new InvalidOperationException("MainWindow.Content is not a FrameworkElement.");
            var layoutSize = new Size(940, 640);
            var layoutRect = new Rect(0, 0, 940, 640);

            static void MeasureAndArrange(Window win, FrameworkElement content, Size size, Rect rect)
            {
                win.ApplyTemplate();
                win.Measure(size);
                win.Arrange(rect);
                content.ApplyTemplate();
                content.Measure(size);
                content.Arrange(rect);
                content.UpdateLayout();
            }

            // Pass 1: Day view + Detail Flow tab (left, default) + expanded group & session filter
            if (viewModel.DetailFlowGroups.Count > 0)
            {
                viewModel.DetailFlowGroups[0].IsExpanded = true;
            }
            MeasureAndArrange(window, root, layoutSize, layoutRect);

            if (window.DayChart.ActualWidth <= 0 || Math.Abs(window.DayChart.ActualHeight - 144) > 1)
                throw new InvalidOperationException("日时间轴尺寸异常。");
            foreach (var point in new[] { new Point(window.DayChart.ActualWidth * 0.13, 29), new Point(0, 98), new Point(920, 98) })
            {
                var hit = new Point(Math.Clamp(point.X, 1, window.DayChart.ActualWidth - 1), point.Y);
                if (System.Windows.Media.VisualTreeHelper.HitTest(window.DayChart, hit)?.VisualHit != window.DayChart)
                    throw new InvalidOperationException("时间轴命中背景异常。");
                window.DayChart.ShowPointer(point);
                MeasureAndArrange(window, root, layoutSize, layoutRect);
                var card = (FrameworkElement)window.HoverLayer.Children[0];
                if (card.Visibility != Visibility.Visible || card.ActualWidth <= 0 || card.ActualHeight <= 0)
                    throw new InvalidOperationException("时间轴悬浮卡未显示。");
            }
            window.DayChart.HidePointer();
            report.Append("day_chart_and_pointer=PASS\n");
            var dayTimeline = viewModel.CurrentDayTimeline;
            if (dayTimeline is { Sessions.Count: > 0 })
            {
                viewModel.SelectedSession = dayTimeline.Sessions[0];
            }
            MeasureAndArrange(window, root, layoutSize, layoutRect);
            int filteredDetailCount = viewModel.DetailSlices.Count;
            viewModel.SelectedSession = null;

            // Pass 2: Day view + Rankings tab (right) + expanded title breakdown
            viewModel.SelectedTabIndex = 1;
            if (viewModel.AppRankings.Count > 0)
            {
                viewModel.AppRankings[0].IsExpanded = true;
            }
            MeasureAndArrange(window, root, layoutSize, layoutRect);
            int expandedTitles = viewModel.AppRankings.Count > 0 ? viewModel.AppRankings[0].TitleBreakdown.Count : 0;

            viewModel.SelectedTabIndex = 2;
            MeasureAndArrange(window, root, layoutSize, layoutRect);
            if (window.RulesPanel.Visibility != Visibility.Visible || window.RulesPanel.ActualHeight <= 0)
                throw new InvalidOperationException("事项绑定页未显示。");
            var appDialog = new BindingWindow(viewModel.Config, viewModel.AppRankings.FirstOrDefault()?.Target);
            MeasureAndArrange(appDialog, (FrameworkElement)appDialog.Content, new Size(540, 600), new Rect(0, 0, 540, 600));
            if (appDialog.CategoryPanel.Children.Count == 0 ||
                (samplePath != null && (appDialog.ScopeBox.SelectedIndex != 0 || appDialog.PatternBox.Text != "")))
                throw new InvalidOperationException("浏览器顶层整程序绑定或归类面板异常。");
            appDialog.Close();
            var siteTarget = viewModel.AppRankings.FirstOrDefault()?.TitleBreakdown.FirstOrDefault()?.Target
                ?? viewModel.AppRankings.FirstOrDefault()?.Target;
            var dialog = new BindingWindow(viewModel.Config, siteTarget);
            MeasureAndArrange(dialog, (FrameworkElement)dialog.Content, new Size(540, 600), new Rect(0, 0, 540, 600));
            if (dialog.CategoryPanel.Children.Count == 0 ||
                (samplePath != null && (dialog.ScopeBox.SelectedIndex != 1 || dialog.PatternBox.Text != "哔哩哔哩" ||
                expandedTitles != 1 || filteredDetailCount != 3)))
                throw new InvalidOperationException("浏览器站点绑定、归类面板或流水筛选异常。");
            dialog.Close();
            report.Append("tabs_and_binding_editor=PASS\n");

            // Pass 3: Week view + WeekBarChart + WeekSummary
            viewModel.SelectedTabIndex = 1;
            viewModel.IsDayView = false;
            MeasureAndArrange(window, root, layoutSize, layoutRect);

            var weekSummary = viewModel.CurrentWeekSummary;
            if (weekSummary is null)
                throw new InvalidOperationException("WeekSummary failed to load in week view.");
            if (root.ActualWidth <= 0 || root.ActualHeight <= 0)
                throw new InvalidOperationException($"Root layout failed to arrange: {root.ActualWidth}x{root.ActualHeight}.");

            var testedDate = viewModel.SelectedDate;
            report.Append($"ledger_status={viewModel.LedgerStatus}\n");
            report.Append($"recorded_dates={viewModel.RecordedDates.Count}\n");
            report.Append($"tested_date={testedDate:yyyy-MM-dd}\n");
            report.Append($"collector_running={viewModel.IsCollectorRunning}\n");
            report.Append($"day_total_active_ms={dayTimeline?.TotalActiveMs ?? 0}\n");
            report.Append($"day_total_formatted={TimelineAggregator.FormatDuration(dayTimeline?.TotalActiveMs ?? 0)}\n");
            report.Append($"day_sessions={dayTimeline?.SessionCount ?? 0}\n");
            report.Append($"day_slices={dayTimeline?.Slices.Count ?? 0}\n");
            report.Append($"day_apps={dayTimeline?.AppRankings.Count ?? 0}\n");
            report.Append($"expanded_top_app_titles={expandedTitles}\n");
            report.Append($"session_filtered_details={filteredDetailCount}\n");
            report.Append($"week_monday={weekSummary.Monday:yyyy-MM-dd}\n");
            report.Append($"week_days={weekSummary.Days.Count}\n");
            report.Append($"week_total_active_ms={weekSummary.TotalActiveMs}\n");
            report.Append($"week_apps={weekSummary.AppRankings.Count}\n");
            report.Append($"layout_desired={root.DesiredSize.Width:0}x{root.DesiredSize.Height:0}\n");
            report.Append($"layout_arranged={root.ActualWidth:0}x{root.ActualHeight:0}\n");
            report.Append("xaml_and_binding_status=PASS\n");

            File.WriteAllText(logPath, report.ToString(), new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
            viewModel.Dispose();
            viewModel = null;
            Shutdown(0);
        }
        catch (Exception ex)
        {
            report.Append("xaml_and_binding_status=FAIL\n");
            report.Append($"error={ex}\n");
            try
            {
                File.WriteAllText(logPath, report.ToString(), new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
            }
            catch
            {
                // Best effort log write.
            }
            viewModel?.Dispose();
            Shutdown(1);
        }
        finally
        {
            if (samplePath != null) File.Delete(samplePath);
        }
    }
}
