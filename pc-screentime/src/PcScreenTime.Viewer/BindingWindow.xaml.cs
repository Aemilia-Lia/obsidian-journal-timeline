using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using PcScreenTime.Core.Engine;
using PcScreenTime.Core.Export;
using PcScreenTime.Core.Models;
using PcScreenTime.Viewer.Models;
using PcScreenTime.Viewer.Services;

namespace PcScreenTime.Viewer;

public partial class BindingWindow : Window
{
    private readonly SharedVaultConfig _config;
    private readonly PcRule? _editing;
    private readonly string[] _patterns;
    private readonly List<(string? CategoryId, string Label, Color Accent, Button Button)> _categoryPills = [];
    private int _lastScope = -1;
    private string _lastNormalizedItem = "";
    private string? _selectedCategoryId;
    private bool _manualCategory;
    private bool _updatingItem;
    public PcRule? Result { get; private set; }
    public CategoryPatch? CategoryEdit { get; private set; }

    public BindingWindow(SharedVaultConfig config, BindingTarget? target = null, PcRule? editing = null)
    {
        InitializeComponent();
        _config = config;
        _editing = editing;
        ProcessBox.Text = editing?.ProcessName ?? target?.Process ?? "";
        _patterns = ["", target?.Site ?? "", target?.Window ?? ""];
        var scope = editing?.MatchType switch
        {
            "app" => 0, "site" => 1, "window" => 2,
            _ when target != null => target.Site != null ? 1 : 0,
            _ => BrowserWindowNormalizer.IsBrowserProcess(ProcessBox.Text) ? 1 : 0
        };
        if (editing != null) _patterns[scope] = editing.Pattern;
        ScopeBox.SelectionChanged += (_, _) =>
        {
            if (_lastScope >= 0) _patterns[_lastScope] = PatternBox.Text;
            _lastScope = ScopeBox.SelectedIndex;
            PatternBox.IsEnabled = _lastScope != 0;
            PatternBox.Text = _patterns[_lastScope];
        };
        ScopeBox.SelectedIndex = scope;
        ProcessBox.TextChanged += (_, _) =>
        {
            if (_editing == null && target == null && ScopeBox.SelectedIndex != 2)
                ScopeBox.SelectedIndex = BrowserWindowNormalizer.IsBrowserProcess(ProcessBox.Text) ? 1 : 0;
        };
        Hint.Text = "保存后相同匹配范围的规则将更新。窗口关键词不区分大小写。";
        var initialItem = editing?.ItemName ?? target?.Item ?? "";
        _lastNormalizedItem = SharedVaultConfig.NormalizeHierarchyTitle(initialItem);
        _selectedCategoryId = config.Categories.Count > 0
            ? config.FindCategory(initialItem)?.CategoryId
            : null;
        _updatingItem = true;
        ItemBox.Text = initialItem;
        _updatingItem = false;
        ItemBox.TextChanged += (_, _) =>
        {
            if (_updatingItem) return;
            var normalized = SharedVaultConfig.NormalizeHierarchyTitle(ItemBox.Text);
            if (!string.Equals(normalized, _lastNormalizedItem, StringComparison.Ordinal))
            {
                var prevMain = SharedVaultConfig.ExtractMainTitle(_lastNormalizedItem);
                var nextMain = SharedVaultConfig.ExtractMainTitle(normalized);
                _lastNormalizedItem = normalized;
                var exact = _config.FindExactCategory(normalized)?.CategoryId;
                if (exact != null)
                {
                    _selectedCategoryId = exact;
                    _manualCategory = false;
                }
                else if (!_manualCategory || !string.Equals(prevMain, nextMain, StringComparison.Ordinal))
                {
                    var fallback = _config.FindCategory(normalized)?.CategoryId;
                    if (fallback != null)
                    {
                        _selectedCategoryId = fallback;
                        _manualCategory = false;
                    }
                    else if (!_manualCategory)
                    {
                        _selectedCategoryId = null;
                    }
                }
            }
            RefreshCategoryState();
        };
        BuildCategoryPicker();
        RefreshCategoryState();
        foreach (var category in config.Categories)
        {
            var bindableKeywords = category.Keywords
                .Where(SharedVaultConfig.IsBindableItem)
                .ToArray();
            if (bindableKeywords.Length == 0) continue;
            var color = new SolidColorBrush(ColorPalette.ParseDisplayColor(category.Color));
            Keywords.Children.Add(new TextBlock { Text = "●  " + category.Name, Foreground = color,
                FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 6, 0, 4) });
            var wrap = new WrapPanel();
            foreach (var keyword in bindableKeywords)
            {
                var catId = category.Id;
                var choice = new Button { Content = keyword, Style = (Style)FindResource("SubtleButtonStyle"),
                    Margin = new Thickness(0, 0, 6, 5), BorderBrush = color };
                choice.Click += (_, _) =>
                {
                    _updatingItem = true;
                    ItemBox.Text = keyword;
                    _updatingItem = false;
                    _lastNormalizedItem = SharedVaultConfig.NormalizeHierarchyTitle(keyword);
                    _selectedCategoryId = catId;
                    _manualCategory = false;
                    RefreshCategoryState();
                    ItemBox.Focus();
                    ItemBox.SelectAll();
                };
                wrap.Children.Add(choice);
            }
            Keywords.Children.Add(wrap);
        }
        Loaded += (_, _) =>
        {
            if (ProcessBox.Text.Length == 0) ProcessBox.Focus();
            else { ItemBox.Focus(); ItemBox.SelectAll(); }
        };
    }

    private void BuildCategoryPicker()
    {
        if (_config.Categories.Count == 0)
        {
            CategoryPanel.Children.Add(new TextBlock
            {
                Text = "绑定日记库并读取词典后可直接归类",
                Foreground = (Brush)FindResource("TextMutedBrush"),
                FontSize = 12
            });
            return;
        }
        AddCategoryPill(null, "未归类", Color.FromRgb(100, 116, 139));
        foreach (var category in _config.Categories)
            AddCategoryPill(category.Id, category.Name, ColorPalette.ParseDisplayColor(category.Color));
    }

    private void AddCategoryPill(string? categoryId, string label, Color accent)
    {
        var pill = new Button
        {
            Style = (Style)FindResource("FilterPillButtonStyle"),
            Margin = new Thickness(0, 0, 6, 6)
        };
        pill.Click += (_, _) =>
        {
            _selectedCategoryId = categoryId;
            _manualCategory = true;
            RefreshCategoryState();
        };
        _categoryPills.Add((categoryId, label, accent, pill));
        CategoryPanel.Children.Add(pill);
    }

    private void RefreshCategoryState()
    {
        if (_config.Categories.Count == 0)
        {
            CategoryLabel.Text = "事项归类";
            return;
        }
        var normalized = SharedVaultConfig.NormalizeHierarchyTitle(ItemBox.Text);
        if (normalized.Length > 0 && !SharedVaultConfig.IsBindableItem(normalized))
        {
            CategoryLabel.Text = "事项归类 · 主事项不能为空，不能绑定二级子事项";
        }
        else
        {
            int colon = normalized.IndexOf(':');
            if (colon > 0)
            {
                var main = normalized[..colon];
                var mainCat = _config.FindExactCategory(main);
                if (mainCat is { } m && (_selectedCategoryId == null || _selectedCategoryId == m.CategoryId))
                {
                    CategoryLabel.Text = $"事项归类 · 不设子项独立分类（跟随主事项归入 {m.CategoryName}）";
                }
                else if (_selectedCategoryId != null)
                {
                    CategoryLabel.Text = $"事项归类（按子事项「{normalized}」独立同步至日记词典）";
                }
                else
                {
                    CategoryLabel.Text = "事项归类（同步至日记词典）";
                }
            }
            else
            {
                CategoryLabel.Text = "事项归类（同步至日记词典）";
            }
        }
        var cardBg = (Brush)FindResource("CardBgBrush");
        var borderLight = (Brush)FindResource("BorderBrushLight");
        var textSecondary = (Brush)FindResource("TextSecondaryBrush");
        foreach (var (categoryId, label, accent, button) in _categoryPills)
        {
            bool selected = _selectedCategoryId == categoryId;
            button.Content = selected ? "● " + label : label;
            button.Background = selected
                ? new SolidColorBrush(Color.FromArgb(34, accent.R, accent.G, accent.B))
                : cardBg;
            button.BorderBrush = selected ? new SolidColorBrush(accent) : borderLight;
            button.Foreground = selected
                ? new SolidColorBrush(categoryId == null ? Color.FromRgb(51, 65, 85) : accent)
                : textSecondary;
        }
    }

    private void OnSave(object sender, RoutedEventArgs e)
    {
        if (TryCommit()) DialogResult = true;
    }

    public bool TryCommit()
    {
        var process = ActivityRecord.NormalizeProcessName(ProcessBox.Text);
        var item = ItemBox.Text.Trim();
        var type = ScopeBox.SelectedIndex switch { 1 => "site", 2 => "window", _ => "app" };
        string pattern = type == "app" ? "" : PatternBox.Text.Trim();
        if (process.Length == 0 || process.IndexOfAny(['/', '\\', ':']) >= 0 ||
            item.Length == 0 || type != "app" && pattern.Length == 0)
        {
            Hint.Text = "请填写进程名、匹配内容和事项名。进程名不能含路径。";
            return false;
        }
        if (type == "site" && !BrowserWindowNormalizer.IsBrowserProcess(process))
        {
            Hint.Text = "按站点绑定需要浏览器进程名，请核对后再保存。";
            return false;
        }
        var normalizedItem = SharedVaultConfig.NormalizeHierarchyTitle(item);
        if (!SharedVaultConfig.IsBindableItem(normalizedItem))
        {
            Hint.Text = "主事项不能为空，不能绑定二级子事项，请使用「主事项」或「主事项:子事项」。";
            return false;
        }
        int colon = normalizedItem.IndexOf(':');
        bool isSubItem = colon > 0;
        var exactCatId = _config.FindExactCategory(normalizedItem)?.CategoryId;
        var mainCatId = isSubItem ? _config.FindExactCategory(normalizedItem[..colon])?.CategoryId : null;
        var currentCatId = exactCatId ?? mainCatId;
        string? targetPatchCatId = isSubItem && (_selectedCategoryId == null || _selectedCategoryId == mainCatId)
            ? null
            : _selectedCategoryId;
        var effectiveCatId = _config.Categories.Count > 0
            ? (isSubItem ? (targetPatchCatId ?? mainCatId) : _selectedCategoryId)
            : currentCatId;
        var rule = new PcRule(type, process, pattern, item, effectiveCatId, DateTimeOffset.Now);
        var existing = _config.Rules.FirstOrDefault(rule.SameTarget);
        if (_editing != null && existing != null && existing != _editing)
        {
            Hint.Text = "已存在相同范围的绑定，请直接编辑对应规则。";
            return false;
        }
        bool needsPatch = _config.Categories.Count > 0 && (isSubItem
            ? targetPatchCatId != exactCatId
            : _selectedCategoryId != currentCatId);
        CategoryEdit = needsPatch
            ? new CategoryPatch(normalizedItem, targetPatchCatId)
            : null;
        Result = rule with { Extra = (_editing ?? existing)?.Extra };
        return true;
    }
}
