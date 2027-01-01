using PcScreenTime.Core.Export;
using System.ComponentModel;
using System.Runtime.CompilerServices;
using System.Windows.Input;
using System.Windows.Media;

namespace PcScreenTime.Viewer.Models;

public abstract class ObservableObject : INotifyPropertyChanged
{
    public event PropertyChangedEventHandler? PropertyChanged;

    protected bool SetProperty<T>(ref T field, T value, [CallerMemberName] string? propertyName = null)
    {
        if (EqualityComparer<T>.Default.Equals(field, value))
            return false;
        field = value;
        OnPropertyChanged(propertyName);
        return true;
    }

    protected void OnPropertyChanged([CallerMemberName] string? propertyName = null) =>
        PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(propertyName));
}

public sealed class RelayCommand(Action execute, Func<bool>? canExecute = null) : ICommand
{
    public event EventHandler? CanExecuteChanged;

    public bool CanExecute(object? parameter) => canExecute?.Invoke() ?? true;

    public void Execute(object? parameter) => execute();

    public void RaiseCanExecuteChanged() => CanExecuteChanged?.Invoke(this, EventArgs.Empty);
}

public sealed class RelayCommand<T>(Action<T?> execute, Func<T?, bool>? canExecute = null) : ICommand
{
    public event EventHandler? CanExecuteChanged;

    public bool CanExecute(object? parameter) => canExecute?.Invoke(Cast(parameter)) ?? true;

    public void Execute(object? parameter) => execute(Cast(parameter));

    public void RaiseCanExecuteChanged() => CanExecuteChanged?.Invoke(this, EventArgs.Empty);

    private static T? Cast(object? parameter) => parameter is T value ? value : default;
}

public sealed record DateOption(DateOnly Date, string Label)
{
    public override string ToString() => Label;
}

public sealed record BindingTarget(string Process, string? Site, string? Window, string? Item)
{
    public string Caption => Item == null ? "绑定" : "已绑 · " + Item;
}

public sealed record RuleRow(PcRule Rule, string CategoryName, Brush Color)
{
    public string Scope => Rule.MatchType switch { "app" => "整程序", "site" => "浏览器站点", _ => "窗口" };
    public string Target => Rule.MatchType == "app" ? Rule.ProcessName : $"{Rule.ProcessName} · {Rule.Pattern}";
}

public sealed class TitleBreakdownItem
{
    public required BindingTarget Target { get; init; }
    public required string WindowTitle { get; init; }
    public required string DurationText { get; init; }
    public required string PercentText { get; init; }
    public required double Ratio { get; init; }
    public required int SwitchCount { get; init; }
    public required string SwitchCountText { get; init; }
    public required Brush AccentBrush { get; init; }
    public required string CopyLineText { get; init; }

    public override string ToString() => $"{WindowTitle} {DurationText}";
}

public sealed class AppRankingItem : ObservableObject
{
    public required BindingTarget Target { get; init; }
    public bool CanBind => Target != null;
    private bool _isExpanded;

    public required string ProcessName { get; init; }
    public required string DisplayName { get; init; }
    public ImageSource? IconImage { get; init; }
    public bool HasIcon => IconImage is not null;
    public required string Initials { get; init; }
    public required Brush AccentBrush { get; init; }
    public required Brush SoftBgBrush { get; init; }
    public required long TotalDurationMs { get; init; }
    public required string DurationText { get; init; }
    public required double ShareRatio { get; init; }
    public required string SharePercentText { get; init; }
    public required string SessionInfoText { get; init; }
    public required string TitleSummaryText { get; init; }
    public required IReadOnlyList<TitleBreakdownItem> TitleBreakdown { get; init; }
    public bool HasTitles => TitleBreakdown.Count > 0;

    public bool IsExpanded
    {
        get => _isExpanded;
        set
        {
            if (SetProperty(ref _isExpanded, value))
                OnPropertyChanged(nameof(ExpandGlyph));
        }
    }

    public string ExpandGlyph => IsExpanded ? "▾" : "▸";

    public ICommand ToggleExpandCommand { get; }

    public AppRankingItem()
    {
        ToggleExpandCommand = new RelayCommand(() =>
        {
            if (HasTitles)
                IsExpanded = !IsExpanded;
        });
    }

    public override string ToString() => $"{DisplayName} {DurationText} ({SharePercentText})";
}

public sealed class TimelineSliceItem
{
    public required BindingTarget Target { get; init; }
    public required long Id { get; init; }
    public required string ProcessName { get; init; }
    public required string DisplayName { get; init; }
    public required string WindowTitle { get; init; }
    public required long StartMs { get; init; }
    public required long EndMs { get; init; }
    public required long DurationMs { get; init; }
    public required string TimeRangeText { get; init; }
    public required string DurationText { get; init; }
    public required Brush AccentBrush { get; init; }
    public required string CopyLineText { get; init; }

    public override string ToString() => $"{TimeRangeText} {DisplayName} {WindowTitle}";
}

public sealed class DetailFlowGroupItem : ObservableObject
{
    public BindingTarget? Target { get; init; }
    public bool CanBind => Target != null;
    private bool _isExpanded;

    public required long StartMs { get; init; }
    public required long EndMs { get; init; }
    public required long ActiveDurationMs { get; init; }
    public required string TimeRangeText { get; init; }
    public required string DurationText { get; init; }
    public required string AppSummaryText { get; init; }
    public required string TitlePreviewText { get; init; }
    public bool HasTitlePreview => !string.IsNullOrWhiteSpace(TitlePreviewText);
    public required string SliceCountText { get; init; }
    public required Brush AccentBrush { get; init; }
    public required IReadOnlyList<TimelineSliceItem> Slices { get; init; }

    public bool IsExpanded
    {
        get => _isExpanded;
        set
        {
            if (SetProperty(ref _isExpanded, value))
                OnPropertyChanged(nameof(ExpandGlyph));
        }
    }

    public string ExpandGlyph => IsExpanded ? "▾" : "▸";

    public ICommand ToggleExpandCommand { get; }

    public DetailFlowGroupItem()
    {
        ToggleExpandCommand = new RelayCommand(() => IsExpanded = !IsExpanded);
    }

    public override string ToString() => $"{TimeRangeText} {AppSummaryText} ({DurationText})";
}
