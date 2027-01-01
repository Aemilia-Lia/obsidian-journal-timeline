using System.Windows;
using System.Windows.Controls;
using PcScreenTime.Core.Export;
using System.Windows.Input;
using PcScreenTime.Viewer.Models;
using PcScreenTime.Viewer.Services;
using PcScreenTime.Viewer.ViewModels;

namespace PcScreenTime.Viewer;

public partial class MainWindow : Window
{
    public static ICommand CopyTextCommand { get; } = new RelayCommand<string>(text =>
    {
        if (string.IsNullOrEmpty(text)) return;
        try
        {
            Clipboard.SetText(text);
        }
        catch
        {
            // Ignore transient clipboard lock.
        }
    });

    private readonly MainViewModel _viewModel;

    public MainWindow() : this(new MainViewModel())
    {
    }

    public MainWindow(MainViewModel viewModel)
    {
        InitializeComponent();
        _viewModel = viewModel;
        DataContext = _viewModel;
        DayChart.AttachOverlay(HoverLayer);
        PageScroll.ScrollChanged += (_, _) => DayChart.HidePointer();
        Deactivated += (_, _) => DayChart.HidePointer();
        _viewModel.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(MainViewModel.LedgerPanelVisible) && _viewModel.LedgerPanelVisible)
                PageScroll.ScrollToTop();
        };
    }

    protected override void OnSourceInitialized(EventArgs e)
    {
        base.OnSourceInitialized(e);
        WindowBoundsHelper.ClampToWorkArea(this);
    }

    protected override void OnActivated(EventArgs e)
    {
        base.OnActivated(e);
        _viewModel.RefreshCollectorStatus();
    }

    protected override void OnClosed(EventArgs e)
    {
        base.OnClosed(e);
        _viewModel.Dispose();
    }

    private void OnSelectDetailTabClick(object sender, RoutedEventArgs e)
    {
        _viewModel.SelectedTabIndex = 0;
    }

    private void OnSelectRankingTabClick(object sender, RoutedEventArgs e)
    {
        _viewModel.SelectedTabIndex = 1;
    }

    private void OnBindingTab(object sender, RoutedEventArgs e) => _viewModel.SelectedTabIndex = 2;

    private void OnSyncRules(object sender, RoutedEventArgs e) => SaveRules(_viewModel.Config.Rules);

    private void OnEditRule(object sender, RoutedEventArgs e)
    {
        var tag = ((Button)sender).Tag;
        var editing = tag as PcRule;
        var editor = new BindingWindow(_viewModel.Config, tag as BindingTarget, editing) { Owner = this };
        if (editor.ShowDialog() != true || editor.Result is not { } rule) return;
        var rules = _viewModel.Config.Rules.ToList();
        int index = editing == null ? rules.FindIndex(rule.SameTarget) : rules.IndexOf(editing);
        if (index >= 0) rules[index] = rule;
        else rules.Add(rule);
        SaveRules(rules, editor.CategoryEdit);
    }

    private void OnClearInvalidRules(object sender, RoutedEventArgs e)
    {
        if (MessageBox.Show(this, "删除所有主事项为空或层级过深的失效绑定？词典不受影响。", "事项绑定",
                MessageBoxButton.YesNo, MessageBoxImage.Question) == MessageBoxResult.Yes)
            SaveRules(_viewModel.Config.Rules.Where(r => SharedVaultConfig.IsBindableItem(r.ItemName)));
    }

    private void OnDeleteRule(object sender, RoutedEventArgs e)
    {
        if (((Button)sender).Tag is PcRule rule &&
            MessageBox.Show(this, $"删除「{rule.ItemName}」的这条绑定？", "事项绑定",
                MessageBoxButton.YesNo, MessageBoxImage.Question) == MessageBoxResult.Yes)
            SaveRules(_viewModel.Config.Rules.Where(r => r != rule));
    }

    private void SaveRules(IEnumerable<PcRule> rules, CategoryPatch? categoryEdit = null)
    {
        try { _viewModel.SaveRules(rules, categoryEdit); }
        catch (Exception ex) when (ex is System.IO.IOException or UnauthorizedAccessException or
            System.Text.Json.JsonException or InvalidOperationException or ArgumentException or FormatException)
        {
            MessageBox.Show(this, ex.Message, "绑定未能同步", MessageBoxButton.OK, MessageBoxImage.Warning);
        }
    }

    private void OnClearSearchClick(object sender, RoutedEventArgs e)
    {
        _viewModel.SearchKeyword = "";
        SearchBox.Focus();
    }

    private void OnChooseVaultClick(object sender, RoutedEventArgs e)
    {
        var picker = new Microsoft.Win32.OpenFolderDialog
        {
            Title = "选择日记仓库根目录（将同步应用与窗口标题）",
            Multiselect = false
        };
        if (picker.ShowDialog(this) == true) _viewModel.BindVault(picker.FolderName);
    }
}
