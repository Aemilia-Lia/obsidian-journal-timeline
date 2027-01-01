using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using PcScreenTime.Core.Engine;
using PcScreenTime.Core.Models;

namespace PcScreenTime.Viewer.Controls;

public sealed class WeekBarChart : FrameworkElement
{
    public static readonly DependencyProperty WeekSummaryProperty = DependencyProperty.Register(
        nameof(WeekSummary),
        typeof(WeekSummary),
        typeof(WeekBarChart),
        new FrameworkPropertyMetadata(null, FrameworkPropertyMetadataOptions.AffectsRender, OnDataChanged));

    public static readonly DependencyProperty SelectedDateProperty = DependencyProperty.Register(
        nameof(SelectedDate),
        typeof(DateOnly),
        typeof(WeekBarChart),
        new FrameworkPropertyMetadata(default(DateOnly), FrameworkPropertyMetadataOptions.AffectsRender));

    public static readonly DependencyProperty DayClickCommandProperty = DependencyProperty.Register(
        nameof(DayClickCommand),
        typeof(ICommand),
        typeof(WeekBarChart),
        new PropertyMetadata(null));

    private static readonly string[] WeekdayLabels = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

    private static readonly SolidColorBrush BarNormalBrush = Freeze(new SolidColorBrush(Color.FromRgb(0x60, 0xA5, 0xFA)));
    private static readonly SolidColorBrush BarHoverBrush = Freeze(new SolidColorBrush(Color.FromRgb(0x3B, 0x82, 0xF6)));
    private static readonly SolidColorBrush BarSelectedBrush = Freeze(new SolidColorBrush(Color.FromRgb(0x25, 0x63, 0xEB)));
    private static readonly SolidColorBrush BarEmptyBrush = Freeze(new SolidColorBrush(Color.FromRgb(0xE5, 0xE7, 0xEB)));
    private static readonly SolidColorBrush ColumnHoverBg = Freeze(new SolidColorBrush(Color.FromArgb(0x14, 0x25, 0x63, 0xEB)));
    private static readonly SolidColorBrush TodayDotBrush = Freeze(new SolidColorBrush(Color.FromRgb(0x0F, 0x76, 0x6E)));
    private static readonly Pen GuidePen = Freeze(new Pen(Freeze(new SolidColorBrush(Color.FromRgb(0xF1, 0xF5, 0xF9))), 1.0));
    private static readonly Pen BaselinePen = Freeze(new Pen(Freeze(new SolidColorBrush(Color.FromRgb(0xE5, 0xE7, 0xEB))), 1.0));
    private static readonly SolidColorBrush PrimaryTextBrush = Freeze(new SolidColorBrush(Color.FromRgb(0x1F, 0x29, 0x37)));
    private static readonly SolidColorBrush MutedTextBrush = Freeze(new SolidColorBrush(Color.FromRgb(0x6B, 0x72, 0x80)));
    private static readonly SolidColorBrush SubtleTextBrush = Freeze(new SolidColorBrush(Color.FromRgb(0x9C, 0xA3, 0xAF)));
    private static readonly Typeface UiTypeface = new(new FontFamily("Microsoft YaHei UI"), FontStyles.Normal, FontWeights.Normal, FontStretches.Normal);
    private static readonly Typeface UiSemiBold = new(new FontFamily("Microsoft YaHei UI"), FontStyles.Normal, FontWeights.SemiBold, FontStretches.Normal);

    private readonly List<DayColumnHitBox> _hitBoxes = [];
    private int _hoveredIndex = -1;
    private readonly ToolTip _toolTip;

    public WeekSummary? WeekSummary
    {
        get => (WeekSummary?)GetValue(WeekSummaryProperty);
        set => SetValue(WeekSummaryProperty, value);
    }

    public DateOnly SelectedDate
    {
        get => (DateOnly)GetValue(SelectedDateProperty);
        set => SetValue(SelectedDateProperty, value);
    }

    public ICommand? DayClickCommand
    {
        get => (ICommand?)GetValue(DayClickCommandProperty);
        set => SetValue(DayClickCommandProperty, value);
    }

    public WeekBarChart()
    {
        SnapsToDevicePixels = true;
        MinHeight = 148;
        Height = 148;
        _toolTip = new ToolTip
        {
            Padding = new Thickness(10, 7, 10, 7),
            Background = Freeze(new SolidColorBrush(Color.FromRgb(0x11, 0x18, 0x27))),
            Foreground = Brushes.White,
            BorderThickness = new Thickness(0)
        };
        ToolTipService.SetInitialShowDelay(this, 100);
        ToolTipService.SetShowDuration(this, 15000);
    }

    private static void OnDataChanged(DependencyObject d, DependencyPropertyChangedEventArgs e)
    {
        if (d is WeekBarChart chart)
        {
            chart._hoveredIndex = -1;
            chart.ToolTip = null;
            chart.Cursor = Cursors.Arrow;
        }
    }

    protected override void OnRender(DrawingContext dc)
    {
        base.OnRender(dc);
        _hitBoxes.Clear();

        double width = ActualWidth;
        double height = ActualHeight;
        if (width < 160 || height < 100 || WeekSummary is null)
            return;

        var summary = WeekSummary;
        double pixelsPerDip = VisualTreeHelper.GetDpi(this).PixelsPerDip;

        const double topArea = 22;
        const double bottomArea = 38;
        const double horizontalPad = 8;
        double plotHeight = Math.Max(36, height - topArea - bottomArea);
        double baselineY = topArea + plotHeight;
        double plotWidth = Math.Max(140, width - horizontalPad * 2);
        double colWidth = plotWidth / 7.0;
        double barWidth = Math.Clamp(colWidth * 0.42, 24, 46);

        // Subtle horizontal guide lines
        dc.DrawLine(GuidePen, new Point(horizontalPad, topArea), new Point(width - horizontalPad, topArea));
        dc.DrawLine(GuidePen, new Point(horizontalPad, topArea + plotHeight * 0.5), new Point(width - horizontalPad, topArea + plotHeight * 0.5));
        dc.DrawLine(BaselinePen, new Point(horizontalPad, baselineY), new Point(width - horizontalPad, baselineY));

        long maxMs = summary.Days.Count == 0 ? 0 : summary.Days.Max(d => d.TotalActiveMs);
        var today = DateOnly.FromDateTime(DateTime.Now);

        for (int i = 0; i < Math.Min(7, summary.Days.Count); i++)
        {
            var day = summary.Days[i];
            var date = summary.Monday.AddDays(i);
            double colX = horizontalPad + i * colWidth;
            double centerX = colX + colWidth / 2.0;

            var hitRect = new Rect(colX + 3, 2, Math.Max(10, colWidth - 6), height - 4);
            _hitBoxes.Add(new DayColumnHitBox(hitRect, i, date, day));

            bool isHovered = i == _hoveredIndex;
            bool isSelected = date == SelectedDate;
            bool isToday = date == today;

            if (isHovered)
            {
                dc.DrawRoundedRectangle(ColumnHoverBg, null, hitRect, 8, 8);
            }

            // Bar
            double barX = centerX - barWidth / 2.0;
            if (day.TotalActiveMs > 0 && maxMs > 0)
            {
                double ratio = (double)day.TotalActiveMs / maxMs;
                double barH = Math.Max(6, ratio * plotHeight);
                double barY = baselineY - barH;
                var brush = isSelected ? BarSelectedBrush : (isHovered ? BarHoverBrush : BarNormalBrush);
                dc.DrawRoundedRectangle(brush, null, new Rect(barX, barY, barWidth, barH), 6, 6);

                // Duration label above bar
                string durationLabel = TimelineAggregator.FormatShortDuration(day.TotalActiveMs);
                var durText = new FormattedText(
                    durationLabel,
                    CultureInfo.CurrentCulture,
                    FlowDirection.LeftToRight,
                    isSelected ? UiSemiBold : UiTypeface,
                    10.5,
                    isSelected ? BarSelectedBrush : PrimaryTextBrush,
                    pixelsPerDip);
                dc.DrawText(durText, new Point(centerX - durText.Width / 2.0, Math.Max(2, barY - durText.Height - 3)));
            }
            else
            {
                const double stubH = 4;
                dc.DrawRoundedRectangle(BarEmptyBrush, null, new Rect(barX, baselineY - stubH, barWidth, stubH), 2, 2);

                var zeroText = new FormattedText(
                    "—",
                    CultureInfo.CurrentCulture,
                    FlowDirection.LeftToRight,
                    UiTypeface,
                    10.5,
                    SubtleTextBrush,
                    pixelsPerDip);
                dc.DrawText(zeroText, new Point(centerX - zeroText.Width / 2.0, baselineY - stubH - zeroText.Height - 2));
            }

            // Weekday label + optional today dot
            var weekText = new FormattedText(
                WeekdayLabels[i],
                CultureInfo.CurrentCulture,
                FlowDirection.LeftToRight,
                (isSelected || isToday) ? UiSemiBold : UiTypeface,
                11.5,
                isSelected ? BarSelectedBrush : PrimaryTextBrush,
                pixelsPerDip);
            double weekX = centerX - weekText.Width / 2.0;
            double weekY = baselineY + 5;
            dc.DrawText(weekText, new Point(weekX, weekY));

            if (isToday)
            {
                dc.DrawEllipse(TodayDotBrush, null, new Point(weekX + weekText.Width + 5, weekY + weekText.Height / 2.0), 2.6, 2.6);
            }

            // MM/dd date label
            var dateText = new FormattedText(
                date.ToString("MM/dd", CultureInfo.InvariantCulture),
                CultureInfo.CurrentCulture,
                FlowDirection.LeftToRight,
                UiTypeface,
                10,
                MutedTextBrush,
                pixelsPerDip);
            dc.DrawText(dateText, new Point(centerX - dateText.Width / 2.0, weekY + weekText.Height + 1));
        }
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        Point pos = e.GetPosition(this);
        int hitIndex = -1;
        DayColumnHitBox? hit = null;

        for (int i = 0; i < _hitBoxes.Count; i++)
        {
            if (_hitBoxes[i].Rect.Contains(pos))
            {
                hitIndex = _hitBoxes[i].Index;
                hit = _hitBoxes[i];
                break;
            }
        }

        if (hitIndex == _hoveredIndex)
            return;

        _hoveredIndex = hitIndex;
        if (hit is not null)
        {
            Cursor = Cursors.Hand;
            _toolTip.Content = BuildTooltip(hit.Date, hit.Day, hit.Index);
            ToolTip = _toolTip;
        }
        else
        {
            Cursor = Cursors.Arrow;
            _toolTip.IsOpen = false;
            ToolTip = null;
        }

        InvalidateVisual();
    }

    protected override void OnMouseLeave(MouseEventArgs e)
    {
        base.OnMouseLeave(e);
        if (_hoveredIndex != -1)
        {
            _hoveredIndex = -1;
            _toolTip.IsOpen = false;
            ToolTip = null;
            Cursor = Cursors.Arrow;
            InvalidateVisual();
        }
    }

    protected override void OnMouseLeftButtonDown(MouseButtonEventArgs e)
    {
        base.OnMouseLeftButtonDown(e);
        if (DayClickCommand is null)
            return;

        Point pos = e.GetPosition(this);
        foreach (var box in _hitBoxes)
        {
            if (box.Rect.Contains(pos))
            {
                if (DayClickCommand.CanExecute(box.Date))
                    DayClickCommand.Execute(box.Date);
                return;
            }
        }
    }

    private static string BuildTooltip(DateOnly date, DayTimeline day, int index)
    {
        string header = $"{date:yyyy-MM-dd}（{WeekdayLabels[index]}）";
        if (day.TotalActiveMs <= 0)
            return $"{header}\n当日暂无活跃记录\n点击查看当日视图";

        string topApp = day.AppRankings.Count > 0
            ? $"\n最常用：{day.AppRankings[0].DisplayName}（{TimelineAggregator.FormatShortDuration(day.AppRankings[0].TotalDurationMs)}）"
            : "";
        return $"{header}\n活跃时长：{TimelineAggregator.FormatDuration(day.TotalActiveMs)}\n活跃时段：{day.SessionCount} 段 · 应用：{day.AppRankings.Count} 个{topApp}\n点击柱条切到当日视图";
    }

    private static T Freeze<T>(T freezable) where T : Freezable
    {
        freezable.Freeze();
        return freezable;
    }

    private sealed record DayColumnHitBox(Rect Rect, int Index, DateOnly Date, DayTimeline Day);
}
