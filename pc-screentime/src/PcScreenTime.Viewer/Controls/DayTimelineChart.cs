using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using PcScreenTime.Core.Engine;
using PcScreenTime.Core.Export;
using PcScreenTime.Core.Models;
using PcScreenTime.Viewer.Services;

namespace PcScreenTime.Viewer.Controls;

public sealed class DayTimelineChart : FrameworkElement
{
    public static readonly DependencyProperty TimelineProperty = DependencyProperty.Register(
        nameof(Timeline), typeof(DayTimeline), typeof(DayTimelineChart),
        new FrameworkPropertyMetadata(null, FrameworkPropertyMetadataOptions.AffectsRender, Rebuild));
    public static readonly DependencyProperty ConfigProperty = DependencyProperty.Register(
        nameof(Config), typeof(SharedVaultConfig), typeof(DayTimelineChart),
        new FrameworkPropertyMetadata(null, FrameworkPropertyMetadataOptions.AffectsRender, Rebuild));
    public static readonly DependencyProperty SelectedSessionProperty = DependencyProperty.Register(
        nameof(SelectedSession), typeof(UsageSession), typeof(DayTimelineChart),
        new FrameworkPropertyMetadata(null, FrameworkPropertyMetadataOptions.AffectsRender));
    public static readonly DependencyProperty SelectSessionCommandProperty = DependencyProperty.Register(
        nameof(SelectSessionCommand), typeof(ICommand), typeof(DayTimelineChart));

    public DayTimeline? Timeline { get => (DayTimeline?)GetValue(TimelineProperty); set => SetValue(TimelineProperty, value); }
    public SharedVaultConfig? Config { get => (SharedVaultConfig?)GetValue(ConfigProperty); set => SetValue(ConfigProperty, value); }
    public UsageSession? SelectedSession { get => (UsageSession?)GetValue(SelectedSessionProperty); set => SetValue(SelectedSessionProperty, value); }
    public ICommand? SelectSessionCommand { get => (ICommand?)GetValue(SelectSessionCommandProperty); set => SetValue(SelectSessionCommandProperty, value); }

    private const double Mid = 69, HalfDay = 720, TrackHeight = 26;
    private double Left => ActualWidth / 30;
    private double TrackWidth => ActualWidth - 2 * Left;
    private static readonly Typeface Mono = new("Consolas");
    private static readonly Brush Ink = new SolidColorBrush(Color.FromRgb(30, 41, 59));
    private static readonly Pen Tick = new(new SolidColorBrush(Color.FromArgb(36, 30, 41, 59)), 1);
    private static readonly Brush Track = new SolidColorBrush(Color.FromArgb(15, 30, 41, 59));
    private sealed record Block(double Start, double End, UsageSession Session, ActivityRecord Slice,
        Brush Fill, string Title, string Category, string Subtitle);

    private readonly List<Block> _blocks = [];
    private Point? _pointer;
    private readonly TextBlock _clock = new() { FontFamily = new FontFamily("Consolas"), FontSize = 15, FontWeight = FontWeights.Bold };
    private readonly Ellipse _dot = new() { Width = 9, Height = 9, Margin = new Thickness(0, 0, 7, 0) };
    private readonly TextBlock _title = new() { TextTrimming = TextTrimming.CharacterEllipsis, FontWeight = FontWeights.SemiBold };
    private readonly TextBlock _detail = new() { TextTrimming = TextTrimming.CharacterEllipsis, FontSize = 12, Foreground = Brushes.SlateGray };
    private readonly TextBlock _subtitle = new() { TextTrimming = TextTrimming.CharacterEllipsis, FontSize = 12, Foreground = Brushes.SlateGray };
    private readonly Border _card = new()
    {
        Background = Brushes.White, BorderBrush = Brushes.LightSteelBlue, BorderThickness = new Thickness(1),
        CornerRadius = new CornerRadius(8), Padding = new Thickness(12, 8, 12, 8), Visibility = Visibility.Collapsed
    };

    public DayTimelineChart()
    {
        Height = 144;
        SnapsToDevicePixels = false;
        var heading = new DockPanel { Margin = new Thickness(0, 3, 0, 3), Children = { _dot, _title } };
        _card.Child = new StackPanel { Children = { _clock, heading, _detail, _subtitle } };
        IsVisibleChanged += (_, _) => HidePointer();
        SizeChanged += (_, _) => HidePointer();
    }

    public void AttachOverlay(Canvas layer) => layer.Children.Add(_card);

    private static void Rebuild(DependencyObject sender, DependencyPropertyChangedEventArgs args)
    {
        var chart = (DayTimelineChart)sender;
        chart.HidePointer();
        chart._blocks.Clear();
        if (chart.Timeline is not { } day || chart.Config is not { } config) return;
        var names = day.AppRankings.ToDictionary(a => a.ProcessName, a =>
            string.IsNullOrWhiteSpace(a.DisplayName) ? a.ProcessName : a.DisplayName);
        double Minute(long ms) => ms == day.DayEndMs ? 1440 :
            DateTimeOffset.FromUnixTimeMilliseconds(ms).LocalDateTime.TimeOfDay.TotalMinutes;
        foreach (var session in day.Sessions)
        foreach (var slice in session.Slices)
        {
            var app = names[slice.ProcessName];
            var rule = config.Match(slice.ProcessName, slice.WindowTitle);
            var category = config.CategoryFor(rule, app);
            var topic = BrowserWindowNormalizer.NormalizeSiteOrWindow(slice.ProcessName, slice.WindowTitle);
            chart._blocks.Add(new Block(Minute(slice.StartMs), Minute(slice.EndMs), session, slice,
                ColorPalette.CategoryBrush(config, category, slice.ProcessName), rule?.ItemName ?? app,
                category?.Name ?? "未归类", rule == null ? topic : $"{app} · {topic}"));
        }
    }

    protected override void OnRender(DrawingContext dc)
    {
        dc.DrawRectangle(Brushes.Transparent, null, new Rect(RenderSize));
        if (TrackWidth <= 0) return;
        var dpi = VisualTreeHelper.GetDpi(this).PixelsPerDip;
        for (int row = 0; row < 2; row++)
        {
            double y = 20 + row * 72, start = row * HalfDay;
            dc.DrawRectangle(Track, null, new Rect(Left, y, TrackWidth, TrackHeight));
            for (int i = 0; i <= 6; i++)
            {
                double x = Left + TrackWidth * i / 6;
                dc.DrawLine(Tick, new Point(x, y - 3), new Point(x, y + TrackHeight + 3));
                var label = new FormattedText((row * 12 + i * 2).ToString("00", CultureInfo.InvariantCulture),
                    CultureInfo.InvariantCulture, FlowDirection.LeftToRight, Mono, 11, Brushes.SlateGray, dpi);
                dc.DrawText(label, new Point(x - (i == 0 ? 0 : i == 6 ? label.Width : label.Width / 2), y + TrackHeight + 5));
            }
            foreach (var block in _blocks)
            {
                double s = Math.Max(block.Start, start), e = Math.Min(block.End, start + HalfDay);
                if (e <= s) continue;
                var rect = new Rect(Left + (s - start) * TrackWidth / HalfDay, y, (e - s) * TrackWidth / HalfDay, TrackHeight);
                dc.DrawRectangle(block.Fill, null, rect);
                if (block.Session == SelectedSession)
                    dc.DrawLine(new Pen(Ink, 2), rect.BottomLeft, rect.BottomRight);
            }
        }

        if (_pointer is not { } p) return;
        var head = new Point(p.X, Mid);
        var edge = new Point(p.X, p.Y < Mid ? 0 : Height);
        dc.DrawLine(new Pen(Brushes.White, 3), head, edge);
        dc.DrawLine(new Pen(Ink, 1.2), head, edge);
        dc.DrawEllipse(Ink, new Pen(Brushes.White, 1), head, 3, 3);
    }

    private static string Clock(double minutes)
    {
        var m = (int)Math.Floor(minutes + 1e-9);
        return $"{m / 60:00}:{m % 60:00}";
    }

    private Block? Resolve(Point point, out double minute)
    {
        double start = point.Y < Mid ? 0 : HalfDay;
        double value = minute = start + Math.Clamp((point.X - Left) / TrackWidth, 0, 1) * HalfDay;
        return _blocks.LastOrDefault(b => b.Start < start + HalfDay && b.End > start &&
            b.Start <= value && (value < b.End || (value == start + HalfDay && value == b.End)));
    }

    internal void ShowPointer(Point point)
    {
        if (TrackWidth <= 0 || _card.Parent is not Canvas layer) return;
        var block = Resolve(point, out var minute);
        var x = Math.Clamp(point.X, Left, Left + TrackWidth);
        _pointer = new Point(x, point.Y);
        Cursor = block == null ? Cursors.Arrow : Cursors.Hand;
        _clock.Text = Clock(minute);
        _dot.Fill = block?.Fill ?? Brushes.LightGray;
        _title.Text = block?.Title ?? "未记录";
        _subtitle.Text = block?.Subtitle ?? "";
        _subtitle.Visibility = block == null ? Visibility.Collapsed : Visibility.Visible;
        var start = block?.Start ?? _blocks.Where(b => b.End <= minute).Select(b => b.End).DefaultIfEmpty(0).Max();
        var end = block?.End ?? _blocks.Where(b => b.Start >= minute).Select(b => b.Start).DefaultIfEmpty(1440).Min();
        var duration = block?.Slice.DurationMs ?? (long)Math.Round((end - start) * 60000);
        _detail.Text = $"{Clock(start)}–{Clock(end)} · {TimelineAggregator.FormatDuration(duration)}" +
            (block == null ? "" : $" · {block.Category}");

        _card.Width = Math.Min(350, Math.Max(0, ActualWidth - 8));
        _card.Visibility = Visibility.Visible;
        _card.Measure(new Size(_card.Width, double.PositiveInfinity));
        var origin = TranslatePoint(new Point(0, 0), layer);
        var top = point.Y < Mid ? origin.Y - _card.DesiredSize.Height : origin.Y + Height;
        Canvas.SetTop(_card, Math.Clamp(top, 0, Math.Max(0, layer.ActualHeight - _card.DesiredSize.Height)));
        Canvas.SetLeft(_card, origin.X + Math.Clamp(x - _card.Width / 2, 4, Math.Max(4, ActualWidth - _card.Width - 4)));
        InvalidateVisual();
    }

    public void HidePointer()
    {
        if (_pointer == null) return;
        _pointer = null;
        _card.Visibility = Visibility.Collapsed;
        Cursor = Cursors.Arrow;
        InvalidateVisual();
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        ShowPointer(e.GetPosition(this));
    }

    protected override void OnMouseLeave(MouseEventArgs e)
    {
        base.OnMouseLeave(e);
        HidePointer();
    }

    protected override void OnMouseLeftButtonDown(MouseButtonEventArgs e)
    {
        base.OnMouseLeftButtonDown(e);
        if (TrackWidth > 0 && Resolve(e.GetPosition(this), out _) is { } hit &&
            SelectSessionCommand?.CanExecute(hit.Session) == true)
        {
            SelectSessionCommand.Execute(hit.Session);
            e.Handled = true;
        }
    }
}
