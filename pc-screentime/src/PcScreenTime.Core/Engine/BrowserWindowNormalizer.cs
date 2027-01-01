using System.Text.RegularExpressions;
using PcScreenTime.Core.Models;

namespace PcScreenTime.Core.Engine;

public static partial class BrowserWindowNormalizer
{
    private static readonly HashSet<string> Browsers =
    [
        "chrome", "msedge", "edge", "firefox", "brave", "arc", "opera", "vivaldi", "360chrome",
        "360se", "qqbrowser", "quark", "waterfox", "librewolf", "floorp", "zen"
    ];

    public static bool IsBrowserProcess(string processName) =>
        Browsers.Contains(ActivityRecord.NormalizeProcessName(processName));

    [GeneratedRegex(@"^(?:(?:\(\d+\)|（\d+）|\[\d+\]|[*●])\s*)+")]
    private static partial Regex Prefix();

    [GeneratedRegex(@"(?:\s+(?:和另外\s*\d+\s*个页面|and\s+\d+\s+more\s+pages?))?(?:\s+[-–—]\s+(?:Personal|Work|Profile\s*\d+|个人(?:资料)?\s*\d*|工作|默认|InPrivate|无痕模式))?\s+[-–—]\s+(?:Google Chrome|Microsoft\s*Edge|(?:Mozilla )?Firefox|Brave|Arc|Vivaldi|Opera(?: GX)?|360(?:极速|安全)浏览器|QQ浏览器|夸克(?:浏览器)?|Waterfox|LibreWolf|Floorp|Zen(?: Browser)?)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex BrowserSuffix();

    [GeneratedRegex(@"\s+[-–—|·_]\s+")]
    private static partial Regex Separator();

    // 先识别站点尾标，再识别前置品牌，避免「如何使用 GitHub - 知乎」误归类。
    [GeneratedRegex(@"(?:^|[\s_·|—–\-/:：])(?<site>哔哩哔哩(?:_bilibili)?|bilibili|B站|YouTube|知乎|GitHub|小红书|百度(?:一下|搜索|知道|百科|贴吧)?|Google(?: 搜索| Search)?|(?:Microsoft )?Bing|必应(?:搜索)?|微博|豆瓣(?:电影|读书|音乐)?|ChatGPT|(?:Google )?Gemini|Claude|Notion|Wikipedia|维基百科(?:，自由的百科全书)?|Twitter|Reddit|淘宝网?|京东(?:商城)?|抖音|Stack Overflow|CSDN(?:博客)?|(?:稀土)?掘金|微信公众平台)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex SiteTail();

    // 单字母 X 必须区分大小写且紧跟明确分隔符，避免误命中 Final Fantasy X / Mac OS X / iPhone X / f(x) = x。
    [GeneratedRegex(@"(?:^|\s[/\-–—|]\s*)X$", RegexOptions.CultureInvariant)]
    private static partial Regex SiteTailX();

    [GeneratedRegex(@"^(GitHub|ChatGPT|Claude|Google Gemini|Gemini|YouTube|Reddit|微博|小红书|知乎|京东|淘宝|哔哩哔哩|微信公众平台|抖音|Notion|豆瓣|Wikipedia|CSDN|Stack Overflow)(?=\s*[-:：|·_—])", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex SiteHead();

    private static readonly string[] CanonicalNames =
        ["YouTube", "GitHub", "Google", "Bing", "ChatGPT", "Gemini", "Claude", "Notion", "Wikipedia", "Reddit", "Stack Overflow", "CSDN", "X"];

    private static string Canonical(string site)
    {
        if (site.StartsWith("百度")) return "百度";
        if (site.StartsWith("豆瓣")) return "豆瓣";
        if (site.StartsWith("淘宝")) return "淘宝";
        if (site.StartsWith("京东")) return "京东";
        if (site.StartsWith("维基百科")) return "Wikipedia";
        if (site.StartsWith("必应")) return "Bing";
        if (site.Equals("B站", StringComparison.OrdinalIgnoreCase) || site.StartsWith("哔哩哔哩") || site.Equals("bilibili", StringComparison.OrdinalIgnoreCase)) return "哔哩哔哩";
        if (site.Equals("Twitter", StringComparison.OrdinalIgnoreCase)) return "X";
        if (site.EndsWith("掘金")) return "掘金";
        if (site.EndsWith("Gemini", StringComparison.OrdinalIgnoreCase)) return "Gemini";
        if (site.EndsWith("Bing", StringComparison.OrdinalIgnoreCase)) return "Bing";
        return CanonicalNames.FirstOrDefault(n => site.StartsWith(n, StringComparison.OrdinalIgnoreCase)) ?? site;
    }

    public static string NormalizeSiteOrWindow(string processName, string rawWindowTitle)
    {
        var title = TimelineAggregator.NormalizeTitle(rawWindowTitle).Trim();
        var topic = Prefix().Replace(title, "");
        if (topic.Length == 0) return title;
        if (!IsBrowserProcess(processName)) return topic;
        topic = BrowserSuffix().Replace(topic.Replace("\u200B", ""), "").Trim();
        var match = SiteTail().Match(topic);
        if (match.Success) return Canonical(match.Groups["site"].Value);
        if (SiteTailX().IsMatch(topic)) return "X";
        var head = SiteHead().Match(topic);
        if (head.Success) return Canonical(head.Value);
        var parts = Separator().Split(topic);
        if (parts.Length > 1 && parts[^1].Length is >= 2 and <= 24) return parts[^1];
        return TimelineAggregator.NormalizeTitle(topic);
    }
}
