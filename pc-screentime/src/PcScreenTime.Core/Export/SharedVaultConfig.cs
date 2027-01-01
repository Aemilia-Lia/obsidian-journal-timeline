using System.Globalization;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using System.Text.Unicode;
using PcScreenTime.Core.Config;
using PcScreenTime.Core.Engine;
using PcScreenTime.Core.Models;

namespace PcScreenTime.Core.Export;

public sealed record DiaryCategory(string Id, string Name, string Color, string[] Keywords);

public sealed record CategoryPatch(string Item, string? CategoryId);

public sealed record PcRule(string MatchType, string ProcessName, string Pattern, string ItemName,
    string? CategoryId = null, DateTimeOffset? UpdatedAt = null)
{
    [JsonExtensionData]
    public Dictionary<string, JsonElement>? Extra { get; init; }

    public bool SameTarget(PcRule other) => MatchType == other.MatchType &&
        ActivityRecord.NormalizeProcessName(ProcessName) == ActivityRecord.NormalizeProcessName(other.ProcessName) &&
        (MatchType == "app" || string.Equals(Pattern, other.Pattern, StringComparison.OrdinalIgnoreCase));
}

public sealed class SharedVaultConfig
{
    private const string Folder = "屏幕时间";
    private const string DictionaryFile = "categories-dict.json";
    private const string Bindings = "item-bindings.pc.json";
    private const string LegacyBindings = "item-bindings.json";
    private const long MaxSafeTimestampMs = 8_640_000_000_000_000L;
    private static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase, WriteIndented = true, NewLine = "\n",
        Encoder = JavaScriptEncoder.Create(UnicodeRanges.All)
    };

    private readonly string _root;
    private readonly string _key;
    private readonly string _local;
    private readonly string _nonEmptyBackup;
    private readonly string _cache;
    private readonly Dictionary<string, DiaryCategory> _keywords = new(StringComparer.Ordinal);
    private JsonNode? _baseRules;
    private JsonObject? _localSnapshot;
    private bool _independentBindings;
    private bool _pending;
    private bool _protectedFromEmpty;
    private List<CategoryPatch> _pendingCategories = [];
    public IReadOnlyList<DiaryCategory> Categories { get; private set; } = [];
    public IReadOnlyList<PcRule> Rules { get; private set; } = [];
    public string DictionarySource { get; private set; } = "未加载词典";
    public bool RetryOnRefresh { get; private set; }
    public bool HasPendingChanges => _pending || _pendingCategories.Count > 0;
    public string BindingStatus { get; private set; } = "仅本机";

    private SharedVaultConfig(string root)
    {
        _root = root;
        _key = VaultKey(root);
        var directory = AppPaths.VaultCacheDirectory(root);
        _local = Path.Combine(directory, "item-bindings-local.json");
        _nonEmptyBackup = Path.Combine(directory, "item-bindings-backup.json");
        _cache = Path.Combine(directory, "categories-cache.json");
    }

    private static string VaultKey(string root) => string.IsNullOrWhiteSpace(root) ? "" :
        Path.GetFullPath(root).TrimEnd('\\', '/').ToUpperInvariant();

    public static string NormalizeHierarchyTitle(string? raw)
    {
        var text = (raw ?? "").Trim();
        if (text.Length == 0) return "";
        var parts = text.Split([':', '：']);
        var first = parts[0].Trim();
        if (first.Length == 0) return text.Replace('：', ':');
        var cleaned = new List<string>(parts.Length) { first };
        for (int i = 1; i < parts.Length; i++)
        {
            var part = parts[i].Trim();
            if (part.Length > 0) cleaned.Add(part);
        }
        return string.Join(":", cleaned);
    }

    public static bool IsSecondLevelSubItem(string? title)
    {
        var normalized = NormalizeHierarchyTitle(title);
        return normalized.Count(c => c == ':') >= 2;
    }

    public static bool IsBindableItem(string? title)
    {
        var item = NormalizeHierarchyTitle(title);
        return item.Length > 0 && item[0] != ':' && item.Count(c => c == ':') < 2;
    }

    public static string ExtractParentHierarchyTitle(string? title)
    {
        var normalized = NormalizeHierarchyTitle(title);
        int index = normalized.LastIndexOf(':');
        return index > 0 ? normalized[..index] : "";
    }

    public static string ExtractMainTitle(string? title)
    {
        var normalized = NormalizeHierarchyTitle(title);
        int index = normalized.IndexOf(':');
        return index > 0 ? normalized[..index] : normalized;
    }

    public static string? ValidateHexColor(string? color)
    {
        var raw = (color ?? "").Trim();
        return raw.Length is 4 or 5 or 7 or 9 && raw[0] == '#' && raw.Skip(1).All(char.IsAsciiHexDigit)
            ? raw
            : null;
    }

    public static string ToDisplayRgbHex(string? color, string fallback = "#94A3B8")
    {
        var raw = ValidateHexColor(color);
        if (raw == null) return fallback;
        return raw.Length is 4 or 5
            ? $"#{raw[1]}{raw[1]}{raw[2]}{raw[2]}{raw[3]}{raw[3]}"
            : raw[..7];
    }

    public static DiaryCategory[] ApplyCategoryPatches(IReadOnlyList<DiaryCategory> categories, IEnumerable<CategoryPatch> patches)
    {
        var current = categories.ToArray();
        if (current.Length == 0) return current;
        foreach (var patch in patches)
        {
            var item = NormalizeHierarchyTitle(patch.Item);
            if (!IsBindableItem(item)) continue;
            var target = string.IsNullOrWhiteSpace(patch.CategoryId) ? null : patch.CategoryId.Trim();
            if (target != null && current.All(c => c.Id != target)) continue;

            int colon = item.IndexOf(':');
            string? effectiveTarget = target;
            if (colon > 0 && target != null)
            {
                var main = item[..colon];
                var mainCategoryId = current.FirstOrDefault(c =>
                    c.Keywords.Any(k => NormalizeHierarchyTitle(k) == main))?.Id;
                if (mainCategoryId == target)
                    effectiveTarget = null;
            }

            current = current.Select(c =>
            {
                var filtered = c.Keywords.Where(k => NormalizeHierarchyTitle(k) != item).ToList();
                if (effectiveTarget != null && c.Id == effectiveTarget) filtered.Add(item);
                return c with { Keywords = filtered.ToArray() };
            }).ToArray();
        }
        return current;
    }

    private static bool CategoriesEqual(IReadOnlyList<DiaryCategory> left, IReadOnlyList<DiaryCategory> right) =>
        left.Count == right.Count && left.Zip(right).All(pair =>
            pair.First.Id == pair.Second.Id &&
            pair.First.Name == pair.Second.Name &&
            pair.First.Color == pair.Second.Color &&
            pair.First.Keywords.SequenceEqual(pair.Second.Keywords, StringComparer.Ordinal));

    private static void UpsertCategoryPatch(List<CategoryPatch> list, CategoryPatch patch)
    {
        var item = NormalizeHierarchyTitle(patch.Item);
        if (!IsBindableItem(item)) return;
        list.RemoveAll(p => NormalizeHierarchyTitle(p.Item) == item);
        list.Add(new CategoryPatch(item, string.IsNullOrWhiteSpace(patch.CategoryId) ? null : patch.CategoryId.Trim()));
    }

    public (string CategoryId, string CategoryName, string ColorHex)? FindExactCategory(string item)
    {
        var normalized = NormalizeHierarchyTitle(item);
        if (normalized.Length == 0 || !_keywords.TryGetValue(normalized, out var c)) return null;
        return (c.Id, c.Name, c.Color);
    }

    public (string CategoryId, string CategoryName, string ColorHex)? FindCategory(string item)
    {
        var normalized = NormalizeHierarchyTitle(item);
        if (normalized.Length == 0) return null;
        if (_keywords.TryGetValue(normalized, out var exact))
            return (exact.Id, exact.Name, exact.Color);
        if (!IsBindableItem(normalized)) return null;
        int colon = normalized.IndexOf(':');
        if (colon > 0 && _keywords.TryGetValue(normalized[..colon], out var main))
            return (main.Id, main.Name, main.Color);
        return null;
    }

    public DiaryCategory? CategoryFor(PcRule? rule, string appName = "")
    {
        if (rule != null && !IsBindableItem(rule.ItemName)) return null;
        var id = Categories.Count > 0
            ? FindCategory(rule?.ItemName ?? appName)?.CategoryId
            : rule?.CategoryId;
        return id == null ? null : Categories.FirstOrDefault(c => c.Id == id);
    }

    public PcRule? Match(string processName, string rawTitle)
    {
        var site = BrowserWindowNormalizer.IsBrowserProcess(processName)
            ? BrowserWindowNormalizer.NormalizeSiteOrWindow(processName, rawTitle) : null;
        return MatchTarget(processName, site, rawTitle);
    }

    // 聚合后的站点或程序没有完整标题，不能拿站点名假扮窗口标题。
    public PcRule? MatchTarget(string processName, string? site = null, string? rawTitle = null)
    {
        var process = ActivityRecord.NormalizeProcessName(processName);
        PcRule? siteRule = null, app = null;
        foreach (var rule in Rules)
        {
            if (rule.ProcessName != process || !IsBindableItem(rule.ItemName)) continue;
            switch (rule.MatchType)
            {
                case "window" when rawTitle?.Contains(rule.Pattern, StringComparison.OrdinalIgnoreCase) == true:
                    return rule;
                case "site" when BrowserWindowNormalizer.IsBrowserProcess(process) &&
                    rule.Pattern.Equals(site, StringComparison.OrdinalIgnoreCase):
                    siteRule ??= rule;
                    break;
                case "app": app ??= rule; break;
            }
        }
        return siteRule ?? app;
    }

    private static bool FileError(Exception e) => e is IOException or UnauthorizedAccessException or
        JsonException or InvalidOperationException or FormatException or ArgumentException;

    private string CheckedPath(params string[] parts)
    {
        if (VaultLedgerSync.ValidateRoot(_root) != VaultStatus.Ready) throw new IOException("请重新绑定仓库根目录。");
        var path = Path.GetFullPath(_root);
        foreach (var part in parts[..^1])
        {
            path = Path.Combine(path, part);
            if (File.Exists(path) || new DirectoryInfo(path).LinkTarget != null) throw new IOException("共享目录路径无效。");
        }
        path = Path.Combine(path, parts[^1]);
        if (Directory.Exists(path) || new FileInfo(path).LinkTarget != null) throw new IOException("共享文件路径无效。");
        return path;
    }

    private static JsonObject? Read(string path)
    {
        try
        {
            using var stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
            return JsonNode.Parse(stream) as JsonObject ?? throw new JsonException("共享文件格式无效。");
        }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
    }

    private JsonObject? Local(string path)
    {
        var obj = Read(path);
        if (obj != null) return obj["vault"]?.GetValue<string>() == _key ? obj : null;

        // 旧版三个单份文件可能分别属于不同仓库，只迁移当前仓库的文件。
        var source = Path.Combine(AppPaths.GetDataDirectory(), Path.GetFileName(path));
        var old = Read(source);
        if (old?["vault"]?.GetValue<string>() is not { } vault || VaultKey(vault) != _key) return null;
        if (vault == _key)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.Move(source, path);
        }
        else
        {
            old["vault"] = _key;
            WriteAtomic(path, old);
        }
        return old;
    }

    private static void WriteAtomic(string path, JsonObject obj, Action? beforeReplace = null)
    {
        var directory = Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temp = Path.Combine(directory.FullName, Path.GetRandomFileName());
        try
        {
            using (var stream = File.Open(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                JsonSerializer.Serialize(stream, obj, Json);
                stream.WriteByte(10);
            }
            beforeReplace?.Invoke();
            if (File.Exists(path)) File.Replace(temp, path, null);
            else File.Move(temp, path);
        }
        finally
        {
            try { if (File.Exists(temp)) File.Delete(temp); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }

    private void LockedCache(Action work)
    {
        using var mutex = new Mutex(false, @"Global\PcScreenTime.CategoryCache." + AppPaths.PathKey(_cache));
        try { if (!mutex.WaitOne(2000)) throw new IOException("词典缓存正在更新，请稍后重试。"); }
        catch (AbandonedMutexException) { }
        try { work(); }
        finally { mutex.ReleaseMutex(); }
    }

    private void ApplyLoadedCategories(IReadOnlyList<DiaryCategory> categories, string source)
    {
        Categories = categories.ToArray();
        _keywords.Clear();
        foreach (var category in Categories)
            foreach (var keyword in category.Keywords)
            {
                var normalized = NormalizeHierarchyTitle(keyword);
                if (normalized.Length > 0) _keywords.TryAdd(normalized, category);
            }
        DictionarySource = source;
    }

    private void WriteDictionaryCache()
    {
        if (_key.Length == 0 || Categories.Count == 0) return;
        try
        {
            LockedCache(() =>
            {
                var cache = new JsonObject
                {
                    ["vault"] = _key,
                    ["schemaVersion"] = 1,
                    ["categories"] = JsonSerializer.SerializeToNode(Categories, Json)
                };
                if (!JsonNode.DeepEquals(cache, Local(_cache))) WriteAtomic(_cache, cache);
            });
        }
        catch (Exception e) when (FileError(e))
        {
            // 本地缓存写失败不影响共享词典/绑定写盘。
        }
    }

    private JsonObject? ReadPluginData()
    {
        if (VaultLedgerSync.ValidateRoot(_root) != VaultStatus.Ready) throw new IOException("请重新绑定仓库根目录。");
        var rootFull = Path.GetFullPath(_root);
        foreach (var configDir in new[] { ".obsidian", ".obsidian-mobile" })
        {
            if (new DirectoryInfo(Path.Combine(rootFull, configDir)) is not { Exists: true, LinkTarget: null })
                continue;
            var obj = Read(CheckedPath(configDir, "plugins", "obsidian-journal-timeline", "data.json"));
            if (obj != null) return obj;
        }
        return null;
    }

    private static DiaryCategory[] ParseLenientCategories(JsonObject obj)
    {
        var categories = obj["categories"]?.Deserialize<DiaryCategory[]>(Json) ?? throw new JsonException();
        if (categories.Any(c => c == null || string.IsNullOrWhiteSpace(c.Id) || string.IsNullOrWhiteSpace(c.Name)))
            throw new JsonException();
        var seenIds = new HashSet<string>(StringComparer.Ordinal);
        return categories.Where(c => seenIds.Add(c.Id.Trim())).Select(c => c with
        {
            Id = c.Id.Trim(),
            Name = c.Name.Trim(),
            Color = ValidateHexColor(c.Color) ?? "#94A3B8",
            Keywords = (c.Keywords ?? []).Where(k => !string.IsNullOrWhiteSpace(k)).Select(k => k.Trim()).Distinct(StringComparer.Ordinal).ToArray()
        }).ToArray();
    }

    private static (DiaryCategory[] Categories, long UpdatedAtMs) ParseStrictDictionary(JsonObject obj)
    {
        if (obj["schemaVersion"] is not { } sv || sv.GetValueKind() != JsonValueKind.Number ||
            !sv.AsValue().TryGetValue<int>(out var ver) || ver != 1)
            throw new JsonException("共享词典版本无效，已保留原文件。");
        long prevMs = 0;
        if (obj["updatedAtMs"] is { } ts)
        {
            if (ts.GetValueKind() != JsonValueKind.Number ||
                ts.ToJsonString().IndexOfAny(['.', 'e', 'E']) >= 0 ||
                !ts.AsValue().TryGetValue<long>(out prevMs) ||
                prevMs is < 0 or > MaxSafeTimestampMs)
                throw new JsonException("共享词典时间戳无效，已保留原文件。");
        }
        if (obj["categories"] is not JsonArray arr || arr.Count == 0)
            throw new JsonException("共享词典分类列表无效，已保留原文件。");
        var seenIds = new HashSet<string>(StringComparer.Ordinal);
        var parsed = new List<DiaryCategory>(arr.Count);
        foreach (var entry in arr)
        {
            if (entry is not JsonObject catObj ||
                catObj["id"] is not { } idNode || idNode.GetValueKind() != JsonValueKind.String ||
                catObj["name"] is not { } nameNode || nameNode.GetValueKind() != JsonValueKind.String ||
                catObj["color"] is not { } colorNode || colorNode.GetValueKind() != JsonValueKind.String ||
                catObj["keywords"] is not JsonArray kwArr)
                throw new JsonException("共享词典分类项无效，已保留原文件。");
            var id = idNode.GetValue<string>().Trim();
            var name = nameNode.GetValue<string>().Trim();
            var color = ValidateHexColor(colorNode.GetValue<string>());
            if (id.Length == 0 || name.Length == 0 || color == null || !seenIds.Add(id))
                throw new JsonException("共享词典分类字段无效，已保留原文件。");
            var keywords = new List<string>(kwArr.Count);
            var seenKw = new HashSet<string>(StringComparer.Ordinal);
            foreach (var kwNode in kwArr)
            {
                if (kwNode == null || kwNode.GetValueKind() != JsonValueKind.String)
                    throw new JsonException("共享词典关键词格式无效，已保留原文件。");
                var kw = kwNode.GetValue<string>().Trim();
                if (kw.Length > 0 && seenKw.Add(kw)) keywords.Add(kw);
            }
            parsed.Add(new DiaryCategory(id, name, color, keywords.ToArray()));
        }
        return (parsed.ToArray(), prevMs);
    }

    private void SetDictionary(JsonObject obj, string source, bool strict = false)
    {
        var categories = strict ? ParseStrictDictionary(obj).Categories : ParseLenientCategories(obj);
        ApplyLoadedCategories(categories, source);
    }

    private void LoadDictionary(bool ready)
    {
        if (ready)
        {
            try
            {
                var obj = Read(CheckedPath(Folder, DictionaryFile));
                var fromShared = obj != null;
                obj ??= ReadPluginData();
                if (obj != null)
                {
                    SetDictionary(obj, fromShared ? "共享词典" : "日记插件", strict: fromShared);
                    WriteDictionaryCache();
                    return;
                }
            }
            catch (Exception e) when (FileError(e))
            {
                if (Categories.Count > 0) return;
            }
        }
        try
        {
            JsonObject? cache = null;
            LockedCache(() => cache = Local(_cache));
            if (cache != null) SetDictionary(cache, "本机缓存");
        }
        catch (Exception e) when (FileError(e)) { /* 缓存损坏不影响记录。 */ }
    }

    private void FlushDictionaryPatches(IReadOnlyList<CategoryPatch> patches)
    {
        if (patches.Count == 0) return;
        var dictPath = CheckedPath(Folder, DictionaryFile);
        var dictObj = Read(dictPath);
        var beforeDict = dictObj?.DeepClone();
        DiaryCategory[] baseCats;
        long prevMs = 0;
        if (dictObj != null)
        {
            (baseCats, prevMs) = ParseStrictDictionary(dictObj);
        }
        else
        {
            var pluginObj = ReadPluginData();
            if (pluginObj != null)
            {
                baseCats = ParseLenientCategories(pluginObj);
                if (pluginObj["categoriesUpdatedAtMs"] is { } ts &&
                    ts.GetValueKind() == JsonValueKind.Number &&
                    ts.ToJsonString().IndexOfAny(['.', 'e', 'E']) < 0 &&
                    ts.AsValue().TryGetValue<long>(out var pMs) &&
                    pMs is >= 0 and <= MaxSafeTimestampMs)
                    prevMs = pMs;
            }
            else
            {
                baseCats = Categories.ToArray();
            }
        }
        if (baseCats.Length == 0) throw new IOException("未找到可用词典，分类修改待同步。");
        var updatedCats = ApplyCategoryPatches(baseCats, patches);
        bool changed = !CategoriesEqual(baseCats, updatedCats);
        if (changed)
        {
            long nextMs = Math.Max(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), prevMs + 1);
            if (nextMs > MaxSafeTimestampMs) throw new JsonException("共享词典时间戳超出安全范围。");
            var outObj = dictObj ?? new JsonObject();
            outObj["schemaVersion"] = 1;
            outObj["updatedAt"] = DateTimeOffset.FromUnixTimeMilliseconds(nextMs).UtcDateTime
                .ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
            outObj["updatedAtMs"] = nextMs;
            outObj["categories"] = JsonSerializer.SerializeToNode(updatedCats, Json);
            WriteAtomic(dictPath, outObj, () =>
            {
                var current = Read(dictPath);
                if (beforeDict == null ? current != null : !JsonNode.DeepEquals(beforeDict, current))
                    throw new IOException("分类词典刚刚发生变化，请重试。");
            });
        }
        ApplyLoadedCategories(updatedCats, dictObj != null || changed ? "共享词典" : DictionarySource);
        WriteDictionaryCache();
    }

    private JsonObject? ReadRawBindingsFile() => Read(CheckedPath(Folder, Bindings));

    private JsonObject? ReadLegacyPcBindings()
    {
        var legacy = Read(CheckedPath(Folder, LegacyBindings));
        if (legacy == null) return null;
        if (legacy["schemaVersion"]?.GetValue<int>() != 1 || legacy["pcRules"] is not JsonArray arr)
            return null;
        if (arr.Count == 0) return null;
        return new JsonObject
        {
            ["schemaVersion"] = 1,
            ["device"] = "pc",
            ["pcRules"] = arr.DeepClone()
        };
    }

    private JsonObject Shared(out JsonNode? beforeRaw, out bool migratedFromLegacy)
    {
        var raw = ReadRawBindingsFile();
        beforeRaw = raw?.DeepClone();
        if (raw != null)
        {
            migratedFromLegacy = false;
            if (raw["schemaVersion"]?.GetValue<int>() != 1 ||
                (raw.ContainsKey("pcRules") && raw["pcRules"] is not JsonArray))
                throw new JsonException("共享绑定格式无效，已保留原文件。");
            raw["device"] ??= "pc";
            raw["pcRules"] ??= new JsonArray();
            return raw;
        }
        var migrated = _independentBindings ? null : ReadLegacyPcBindings();
        if (migrated != null)
        {
            migratedFromLegacy = true;
            return migrated;
        }
        migratedFromLegacy = false;
        return new JsonObject { ["schemaVersion"] = 1, ["device"] = "pc", ["pcRules"] = new JsonArray() };
    }

    private static PcRule[] ParseRules(JsonNode? node)
    {
        var rules = node?.Deserialize<PcRule[]>(Json) ?? [];
        if (rules.Any(r => r == null || r.MatchType is not ("site" or "app" or "window") ||
            string.IsNullOrWhiteSpace(r.ItemName) || string.IsNullOrWhiteSpace(r.ProcessName) ||
            (r.MatchType != "app" && string.IsNullOrWhiteSpace(r.Pattern)))) throw new JsonException("电脑绑定规则格式无效。");
        return rules.Select(r => r with { ProcessName = ActivityRecord.NormalizeProcessName(r.ProcessName),
            Pattern = r.MatchType == "app" ? "" : r.Pattern.Trim() }).ToArray();
    }

    private static List<CategoryPatch> ParseCategoryPatches(JsonNode? node)
    {
        var raw = node?.Deserialize<CategoryPatch[]>(Json) ?? [];
        var normalized = new List<CategoryPatch>(raw.Length);
        foreach (var patch in raw)
        {
            if (patch != null && !string.IsNullOrWhiteSpace(patch.Item))
                UpsertCategoryPatch(normalized, patch);
        }
        return normalized;
    }

    private JsonObject Backup() => new()
    {
        ["schemaVersion"] = 1, ["vault"] = _key, ["pending"] = _pending,
        ["protectedFromEmpty"] = _protectedFromEmpty,
        ["independentBindings"] = _independentBindings,
        ["retryOnRefresh"] = RetryOnRefresh,
        ["pendingCategories"] = JsonSerializer.SerializeToNode(_pendingCategories, Json),
        ["baseRules"] = _baseRules?.DeepClone(), ["pcRules"] = JsonSerializer.SerializeToNode(Rules, Json)
    };

    private void SaveSnapshot(JsonObject snapshot)
    {
        if (!JsonNode.DeepEquals(snapshot, _localSnapshot)) WriteAtomic(_local, snapshot);
        _localSnapshot = snapshot;
    }

    private void SaveNonEmptyBackup()
    {
        try
        {
            var existing = Local(_nonEmptyBackup);
            if (Rules.Count == 0) return;
            var rulesNode = JsonSerializer.SerializeToNode(Rules, Json);
            if (existing != null && JsonNode.DeepEquals(existing["pcRules"], rulesNode)) return;
            WriteAtomic(_nonEmptyBackup, new JsonObject
            {
                ["schemaVersion"] = 1,
                ["vault"] = _key,
                ["updatedAt"] = DateTimeOffset.Now,
                ["pcRules"] = rulesNode
            });
        }
        catch (Exception e) when (FileError(e))
        {
            // 本机非空快照写失败不影响主流程。
        }
    }

    private void Locked(Action work)
    {
        var target = _key.Length == 0 ? _local : Path.Combine(_key, Folder, Bindings);
        using var mutex = new Mutex(false, @"Global\PcScreenTime.Bindings." + AppPaths.PathKey(target));
        try { if (!mutex.WaitOne(2000)) throw new IOException("绑定正在更新，请稍后重试。"); }
        catch (AbandonedMutexException) { }
        try { work(); }
        finally { mutex.ReleaseMutex(); }
    }

    public static SharedVaultConfig Load(string root)
    {
        var config = new SharedVaultConfig(root);
        var ready = VaultLedgerSync.ValidateRoot(root) == VaultStatus.Ready;
        config.LoadDictionary(ready);
        try
        {
            config.Locked(() =>
            {
                var local = config._localSnapshot = config.Local(config._local);
                if (local != null)
                {
                    config.Rules = ParseRules(local["pcRules"]);
                    config._baseRules = local["baseRules"];
                    config._independentBindings = local["independentBindings"]?.GetValue<bool>()
                        ?? (config._baseRules != null);
                    config.RetryOnRefresh = local["retryOnRefresh"]?.GetValue<bool>() == true;
                    config._pending = local["pending"]?.GetValue<bool>() == true;
                    config._protectedFromEmpty = local["protectedFromEmpty"]?.GetValue<bool>() == true;
                    config._pendingCategories = ParseCategoryPatches(local["pendingCategories"]);
                    if (config._pendingCategories.Count > 0 && config.Categories.Count > 0)
                        config.ApplyLoadedCategories(
                            ApplyCategoryPatches(config.Categories, config._pendingCategories),
                            config.DictionarySource);
                }
                // 首次看到独立文件即记住，独占锁或待上传队列都可能阻止本次读取。
                if (ready && !config._independentBindings && File.Exists(config.CheckedPath(Folder, Bindings)))
                {
                    config._independentBindings = true;
                    config.SaveSnapshot(config.Backup());
                }
                if (!ready || config.HasPendingChanges)
                {
                    if (root.Length > 0)
                        config.BindingStatus = !ready
                            ? "离线 · 仅本机"
                            : config._protectedFromEmpty
                                ? "共享电脑规则为空，已保留本机绑定"
                                : "本机有待同步修改";
                    config.SaveNonEmptyBackup();
                    return;
                }
                var shared = config.Shared(out var beforeRaw, out var migratedFromLegacy);
                config._independentBindings |= beforeRaw != null;
                var sharedRules = ParseRules(shared["pcRules"]);
                // 防止共享文件被误清空或误删时，把本机规则和本地缓存一并洗白。
                if (sharedRules.Length == 0 && config.Rules.Count > 0)
                {
                    config._baseRules = new JsonArray();
                    config._pending = true;
                    config._protectedFromEmpty = true;
                    config.BindingStatus = "共享电脑规则为空，已保留本机绑定";
                    config.SaveSnapshot(config.Backup());
                    config.SaveNonEmptyBackup();
                    return;
                }
                if (migratedFromLegacy && sharedRules.Length > 0)
                {
                    shared["updatedAt"] = DateTimeOffset.Now;
                    WriteAtomic(config.CheckedPath(Folder, Bindings), shared, () =>
                    {
                        if (config.ReadRawBindingsFile() != null)
                            throw new IOException("共享绑定刚刚发生变化，请重试。");
                    });
                }
                config._independentBindings |= migratedFromLegacy;
                config.Rules = sharedRules;
                config._baseRules = shared["pcRules"];
                config._protectedFromEmpty = false;
                config.BindingStatus = "已共享";
                config.SaveSnapshot(config.Backup());
                config.SaveNonEmptyBackup();
            });
        }
        catch (Exception e) when (FileError(e)) { config.BindingStatus = "共享绑定读取异常，请检查文件"; }
        return config;
    }

    private static bool ExtraEquals(Dictionary<string, JsonElement>? left, Dictionary<string, JsonElement>? right)
    {
        int leftCount = left?.Count ?? 0, rightCount = right?.Count ?? 0;
        if (leftCount != rightCount) return false;
        if (leftCount == 0) return true;
        foreach (var (key, value) in left!)
        {
            if (!right!.TryGetValue(key, out var other)) return false;
            if (!JsonNode.DeepEquals(JsonNode.Parse(value.GetRawText()), JsonNode.Parse(other.GetRawText())))
                return false;
        }
        return true;
    }

    private static bool RuleEquals(PcRule left, PcRule right, bool ignoreCategoryId) =>
        left.SameTarget(right) &&
        string.Equals(left.Pattern, right.Pattern, StringComparison.Ordinal) &&
        string.Equals(left.ItemName, right.ItemName, StringComparison.Ordinal) &&
        (ignoreCategoryId || string.Equals(left.CategoryId, right.CategoryId, StringComparison.Ordinal)) &&
        left.UpdatedAt == right.UpdatedAt &&
        ExtraEquals(left.Extra, right.Extra);

    public static PcRule[] MergeRules(
        IReadOnlyList<PcRule> baseRules,
        IReadOnlyList<PcRule> remoteRules,
        IReadOnlyList<PcRule> localRules,
        bool ignoreCategoryId = false)
    {
        var merged = new List<PcRule>(remoteRules.Count + localRules.Count);
        foreach (var remote in remoteRules)
        {
            if (merged.Any(remote.SameTarget)) continue;
            var baseRule = baseRules.FirstOrDefault(remote.SameTarget);
            var local = localRules.FirstOrDefault(remote.SameTarget);
            if (local != null)
            {
                bool localModified = baseRule == null || !RuleEquals(baseRule, local, ignoreCategoryId);
                merged.Add(localModified
                    ? (local.Extra == null && remote.Extra != null ? local with { Extra = remote.Extra } : local)
                    : remote);
            }
            else if (baseRule == null)
            {
                merged.Add(remote);
            }
        }
        foreach (var local in localRules)
        {
            if (remoteRules.Any(local.SameTarget) || merged.Any(local.SameTarget)) continue;
            var baseRule = baseRules.FirstOrDefault(local.SameTarget);
            if (baseRule == null || !RuleEquals(baseRule, local, ignoreCategoryId))
                merged.Add(local);
        }
        return merged.ToArray();
    }

    private PcRule[] WithCategories(PcRule[] rules) => Categories.Count == 0 ? rules :
        rules.Select(r => IsBindableItem(r.ItemName)
            ? r with { CategoryId = FindCategory(r.ItemName)?.CategoryId } : r).ToArray();

    public void SaveRules(IEnumerable<PcRule> rules, CategoryPatch? categoryEdit = null)
    {
        var next = ParseRules(JsonSerializer.SerializeToNode(rules, Json));
        // 允许原封不动保留尚未清理的旧规则，每条旧规则最多沿用一次。
        var quarantined = Rules.Where(r => !IsBindableItem(r.ItemName)).ToList();
        foreach (var rule in next.Where(r => !IsBindableItem(r.ItemName)))
        {
            int index = quarantined.FindIndex(old => RuleEquals(old, rule, false));
            if (index < 0)
                throw new InvalidOperationException("主事项不能为空，不能绑定二级子事项，请使用「主事项」或「主事项:子事项」。");
            quarantined.RemoveAt(index);
        }

        Locked(() =>
        {
            var patches = _pendingCategories.ToList();
            if (categoryEdit != null) UpsertCategoryPatch(patches, categoryEdit);
            var ready = VaultLedgerSync.ValidateRoot(_root) == VaultStatus.Ready;
            var wasPending = HasPendingChanges;
            var local = Local(_local);
            if ((wasPending || local?["pending"]?.GetValue<bool>() == true) && !JsonNode.DeepEquals(local, _localSnapshot))
                throw new IOException("本机待同步修改已更改，请先刷新。");
            _independentBindings |= local?["independentBindings"]?.GetValue<bool>() == true;

            // 先校验版本冲突。共享文件正被占用时仍须先把用户意图写入本机。
            JsonNode? beforeRaw = null;
            JsonObject? shared = null;
            Exception? unavailable = null;
            if (ready)
            {
                try
                {
                    shared = Shared(out beforeRaw, out _);
                    _independentBindings |= beforeRaw != null;
                }
                catch (Exception error) when (error is IOException or UnauthorizedAccessException)
                {
                    unavailable = error;
                }

                if (shared != null && !JsonNode.DeepEquals(_baseRules ?? new JsonArray(), shared["pcRules"]))
                {
                    var remoteRules = ParseRules(shared["pcRules"]);
                    var baseRules = ParseRules(_baseRules);
                    // 远端意外清空不等同于逐条删除，仍保留本机非空写入。
                    if (!(remoteRules.Length == 0 && baseRules.Length > 0 && next.Length > 0))
                    {
                        if (!wasPending)
                            throw new IOException("共享电脑规则已更改，请先重新加载并核对本机修改。");
                        next = MergeRules(baseRules, remoteRules, next, Categories.Count > 0);
                    }
                }
            }

            var intent = Backup();
            intent["pending"] = true;
            intent["protectedFromEmpty"] = !ready && _protectedFromEmpty && next.Length > 0;
            intent["retryOnRefresh"] = ready;
            intent["pcRules"] = JsonSerializer.SerializeToNode(next, Json);
            intent["pendingCategories"] = JsonSerializer.SerializeToNode(patches, Json);
            SaveSnapshot(intent);
            Rules = next;
            _pending = true;
            _protectedFromEmpty = intent["protectedFromEmpty"]!.GetValue<bool>();
            RetryOnRefresh = ready;
            _pendingCategories = patches;
            BindingStatus = "仅本机 · 绑定待同步";
            SaveNonEmptyBackup();

            if (!ready)
            {
                if (Categories.Count > 0 && patches.Count > 0)
                {
                    ApplyLoadedCategories(ApplyCategoryPatches(Categories, patches), DictionarySource);
                    WriteDictionaryCache();
                }
                Rules = WithCategories(next);
                SaveSnapshot(Backup());
                SaveNonEmptyBackup();
                return;
            }

            bool dictionaryDone = false;
            try
            {
                if (unavailable != null) throw unavailable;
                if (patches.Count > 0)
                {
                    FlushDictionaryPatches(patches);
                    dictionaryDone = true;
                    _pendingCategories = [];
                    SaveSnapshot(Backup());
                }
                Rules = WithCategories(next);
                shared!["device"] = "pc";
                shared["pcRules"] = JsonSerializer.SerializeToNode(Rules, Json);
                shared["updatedAt"] = DateTimeOffset.Now;
                WriteAtomic(CheckedPath(Folder, Bindings), shared, () =>
                {
                    if (!JsonNode.DeepEquals(beforeRaw, ReadRawBindingsFile()))
                        throw new IOException("共享绑定刚刚发生变化，请重试。");
                });
            }
            catch (Exception error) when (FileError(error))
            {
                BindingStatus = (dictionaryDone ? "词典已同步，" : "") + "绑定已保存在本机，刷新时重试";
                if (error is JsonException) throw;
                throw new IOException($"{BindingStatus} · {error.Message}", error);
            }

            _independentBindings = true;
            _baseRules = shared["pcRules"];
            _pending = RetryOnRefresh = false;
            BindingStatus = "已共享";
            SaveSnapshot(Backup());
            SaveNonEmptyBackup();
        });
    }
}
