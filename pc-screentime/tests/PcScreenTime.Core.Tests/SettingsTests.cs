using PcScreenTime.Core.Config;
using PcScreenTime.Core.Storage;

namespace PcScreenTime.Core.Tests;

[CollectionDefinition("Data directory", DisableParallelization = true)]
public class DataDirectoryCollection;

[Collection("Data directory")]
public class SettingsTests
{
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("{")]
    [InlineData("null")]
    [InlineData("{\"IdleTimeoutSeconds\":\"bad\"}")]
    public void MissingOrDamagedFileReturnsFreshDefaults(string? json)
    {
        using var temp = new TempDirectory();
        var path = Path.Combine(temp.Root, "settings.json");
        if (json != null) File.WriteAllText(path, json);
        var settings = SettingsStore.Load(path);
        Assert.Equal(300, settings.IdleTimeoutSeconds);
        Assert.True(settings.ExemptFullscreen);
        Assert.True(settings.ExemptAudioPlayback);
        Assert.Equal(3_000, settings.MinSliceDurationMs);
        Assert.True(settings.HideSystemShell);
        Assert.Equal(180_000, settings.SessionMergeGapMs);
        Assert.Equal("", settings.DiaryVaultPath);
        if (json != null) Assert.Equal(json, File.ReadAllText(path));
        else Assert.False(File.Exists(path));
    }

    [Fact]
    public void UpgradeIgnoresRetiredFieldsEvenWhenTheirShapesAreInvalid()
    {
        using var temp = new TempDirectory();
        var path = Path.Combine(temp.Root, "settings.json");
        File.WriteAllText(path, """
            {
              "IdleTimeoutSeconds": 42, "ExemptFullscreen": false, "ExemptAudioPlayback": false,
              "HideSystemShell": false, "MinSliceDurationMs": 200, "SessionMergeGapMs": 4500,
              "DiaryVaultPath": "C:\\仓库\\日记",
              "DefaultMainProject": null, "ExportMinMinutes": "old", "CategoryRules": [null], "extra": {}
            }
            """);
        var settings = SettingsStore.Load(path);
        SettingsStore.Save(settings, path);
        var saved = SettingsStore.Load(path);
        Assert.Equal(@"C:\仓库\日记", saved.DiaryVaultPath);
        Assert.Equal(42, saved.IdleTimeoutSeconds);
        Assert.False(saved.ExemptFullscreen);
        Assert.False(saved.ExemptAudioPlayback);
        Assert.False(saved.HideSystemShell);
        Assert.Equal(200, saved.MinSliceDurationMs);
        Assert.Equal(4500, saved.SessionMergeGapMs);
        var json = File.ReadAllText(path);
        Assert.DoesNotContain("CategoryRules", json);
        Assert.DoesNotContain("ExportMinMinutes", json);
        Assert.DoesNotContain("DefaultMainProject", json);
    }

    [Fact]
    public void NullVaultDoesNotResetOtherPreferences()
    {
        using var temp = new TempDirectory();
        var path = Path.Combine(temp.Root, "settings.json");
        File.WriteAllText(path, """{"DiaryVaultPath":null,"HideSystemShell":false}""");
        var settings = SettingsStore.Load(path);
        Assert.False(settings.HideSystemShell);
        Assert.Empty(settings.DiaryVaultPath);
    }

    [Fact]
    public async Task FourReadersAndFourWritersNeverObserveDefaultsOrMixedVersions()
    {
        using var temp = new TempDirectory();
        string target = Path.Combine(temp.Root, "settings.json");
        using var gate = new Barrier(8);
        void Write(int version) => SettingsStore.Save(new()
        {
            IdleTimeoutSeconds = version, DiaryVaultPath = $"版本{version}"
        }, target);
        Write(1000);
        var workers = Enumerable.Range(0, 8).Select(index => Task.Factory.StartNew(() =>
        {
            gate.SignalAndWait();
            for (int i = 0; i < 250; i++)
            {
                if (index < 4) Write(1000 + index * 250 + i);
                else
                {
                    var settings = SettingsStore.Load(Path.Combine(temp.Root, ".", "settings.json"));
                    Assert.InRange(settings.IdleTimeoutSeconds, 1000, 1999);
                    Assert.Equal($"版本{settings.IdleTimeoutSeconds}", settings.DiaryVaultPath);
                }
            }
        }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default)).ToArray();
        await Task.WhenAll(workers);
        Assert.Single(Directory.GetFiles(temp.Root));
    }

    [Fact]
    public void SharedReaderKeepsOldSnapshotWhileNewReaderGetsReplacement()
    {
        using var temp = new TempDirectory();
        string target = Path.Combine(temp.Root, "settings.json");
        SettingsStore.Save(new() { IdleTimeoutSeconds = 700 }, target);
        using var reader = File.Open(target, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        SettingsStore.Save(new() { IdleTimeoutSeconds = 800 }, target);
        Assert.Equal(700, System.Text.Json.JsonSerializer.Deserialize<UserSettings>(reader)!.IdleTimeoutSeconds);
        Assert.Equal(800, SettingsStore.Load(target).IdleTimeoutSeconds);
    }

    [Fact]
    public void LockedFileDoesNotSilentlyReturnDefaults()
    {
        using var temp = new TempDirectory();
        string target = Path.Combine(temp.Root, "settings.json");
        SettingsStore.Save(new() { IdleTimeoutSeconds = 800 }, target);
        using (File.Open(target, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
            Assert.ThrowsAny<IOException>(() => SettingsStore.Load(target));
        Assert.Equal(800, SettingsStore.Load(target).IdleTimeoutSeconds);
    }

    [Fact]
    public void OverrideIsUsedByAllDefaultPathsAndStores()
    {
        using var temp = new TempDirectory();
        var root = Path.Combine(temp.Root, "本地归档");
        const string variable = "PCSCREENTIME_DATA_DIR";
        var original = Environment.GetEnvironmentVariable(variable);
        try
        {
            Environment.SetEnvironmentVariable(variable, root);
            Assert.Equal(root, AppPaths.GetDataDirectory());
            Assert.True(Directory.Exists(root));
            Assert.Equal(Path.Combine(root, "icons"), AppPaths.GetIconsDirectory());
            Assert.True(Directory.Exists(AppPaths.GetIconsDirectory()));
            Assert.Equal(Path.Combine(root, "logs"), AppPaths.GetLogsDirectory());
            Assert.True(Directory.Exists(AppPaths.GetLogsDirectory()));
            using var db = new ScreenTimeDatabase();
            Assert.True(File.Exists(Path.Combine(root, "screentime.db")));
            Assert.Equal(0, db.GetSliceCount());
            SettingsStore.Save(new());
            SettingsStore.Save(new()
            {
                IdleTimeoutSeconds = 600,
                HideSystemShell = false,
                DiaryVaultPath = root
            });
            Assert.True(File.Exists(Path.Combine(root, "settings.json")));
            var loaded = SettingsStore.Load();
            Assert.Equal(root, loaded.DiaryVaultPath);
            Assert.Equal(600, loaded.IdleTimeoutSeconds);
            Assert.False(loaded.HideSystemShell);
        }
        finally
        {
            Environment.SetEnvironmentVariable(variable, original);
        }
    }

    [Theory]
    [InlineData(0, -1, 0)]
    [InlineData(-5, -100, -1)]
    public void LoadNormalizesInvalidNumericSettings(int idle, int minSlice, int mergeGap)
    {
        using var temp = new TempDirectory();
        var path = Path.Combine(temp.Root, "settings.json");
        var json = $$"""
            {
              "IdleTimeoutSeconds": {{idle}},
              "MinSliceDurationMs": {{minSlice}},
              "SessionMergeGapMs": {{mergeGap}},
              "HideSystemShell": false
            }
            """;
        File.WriteAllText(path, json);

        var loaded = SettingsStore.Load(path);
        Assert.Equal(300, loaded.IdleTimeoutSeconds);
        Assert.Equal(0, loaded.MinSliceDurationMs);
        Assert.Equal(180_000, loaded.SessionMergeGapMs);
        Assert.False(loaded.HideSystemShell);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-5)]
    public void SaveNormalizesInvalidNumericSettings(int idleTimeout)
    {
        using var temp = new TempDirectory();
        var path = Path.Combine(temp.Root, "settings.json");
        var invalid = new UserSettings
        {
            IdleTimeoutSeconds = idleTimeout,
            MinSliceDurationMs = -1,
            SessionMergeGapMs = 0,
            HideSystemShell = false,
        };

        SettingsStore.Save(invalid, path);
        var loaded = SettingsStore.Load(path);
        Assert.Equal(300, loaded.IdleTimeoutSeconds);
        Assert.Equal(0, loaded.MinSliceDurationMs);
        Assert.Equal(180_000, loaded.SessionMergeGapMs);
        Assert.False(loaded.HideSystemShell);

        var rawJson = File.ReadAllText(path);
        Assert.Contains("\"IdleTimeoutSeconds\": 300", rawJson);
        Assert.Contains("\"MinSliceDurationMs\": 0", rawJson);
        Assert.Contains("\"SessionMergeGapMs\": 180000", rawJson);
    }
}
