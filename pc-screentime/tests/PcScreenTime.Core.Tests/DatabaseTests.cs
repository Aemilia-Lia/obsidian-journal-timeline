using Microsoft.Data.Sqlite;
using PcScreenTime.Core.Engine;
using PcScreenTime.Core.Models;
using PcScreenTime.Core.Storage;

namespace PcScreenTime.Core.Tests;

public class DatabaseTests
{
    private static ActivityRecord Editor(long start, long end, string title = "编辑器") =>
        new(0, "Editor.EXE", "旧名称", @"C:\Editor.exe", title, start, end);

    [Fact]
    public void RangeClipsOnlyOverlapsInOriginalStartAndIdOrder()
    {
        using var temp = new TempDirectory();
        using var db = new ScreenTimeDatabase(temp.DatabasePath);
        Assert.Equal(0, db.InsertSlice(Editor(10, 10)));
        Assert.Equal(0, db.InsertSlice(Editor(11, 10)));
        db.InsertSlice(Editor(0, 10));
        db.InsertSlice(Editor(20, 21));
        long later = db.InsertSlice(Editor(15, 30));
        long earlier = db.InsertSlice(Editor(5, 18));
        long tied = db.InsertSlice(Editor(5, 25));
        Assert.Equal(5, db.GetSliceCount());
        Assert.Empty(db.QuerySlicesInRange(20, 20));
        Assert.Empty(db.QuerySlicesInRange(21, 20));
        Assert.Collection(db.QuerySlicesInRange(10, 20),
            s => Assert.Equal((earlier, 10L, 18L), (s.Id, s.StartMs, s.EndMs)),
            s => Assert.Equal((tied, 10L, 20L), (s.Id, s.StartMs, s.EndMs)),
            s => Assert.Equal((later, 15L, 20L), (s.Id, s.StartMs, s.EndMs)));
    }

    [Fact]
    public void RecordedDatesIncludeIntermediateDaysButExcludeMidnightEndpoint()
    {
        using var temp = new TempDirectory();
        using var db = new ScreenTimeDatabase(temp.DatabasePath);
        var zone = TimeZoneInfo.CreateCustomTimeZone("UTC+8", TimeSpan.FromHours(8), "UTC+8", "UTC+8");
        var first = new DateOnly(2026, 12, 27);
        long end = new DateTimeOffset(2026, 12, 30, 0, 0, 0, zone.BaseUtcOffset).ToUnixTimeMilliseconds();
        db.InsertSlice(Editor(end - 2 * 86_400_000 - 1, end));
        Assert.Equal(new[] { first.AddDays(2), first.AddDays(1), first }, db.GetRecordedDates(zone));
        db.InsertSlice(Editor(end, end + 1));
        Assert.Equal(first.AddDays(3), db.GetRecordedDates(zone)[0]);
        Assert.Equal(first.AddDays(2), db.GetRecordedDates(TimeZoneInfo.Utc)[0]);
    }

    [Fact]
    public async Task WalWriterCanCommitWhileReadSnapshotIsOpen()
    {
        using var temp = new TempDirectory();
        using var writer = new ScreenTimeDatabase(temp.DatabasePath);
        using var viewer = new ScreenTimeDatabase(temp.DatabasePath);
        writer.InsertSlice(Editor(0, 5_000));
        using var snapshot = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = temp.DatabasePath, Pooling = false
        }.ToString());
        snapshot.Open();
        using var command = snapshot.CreateCommand();
        command.CommandText = "PRAGMA journal_mode;";
        Assert.Equal("wal", command.ExecuteScalar());
        using var transaction = snapshot.BeginTransaction(deferred: true);
        command.Transaction = transaction;
        command.CommandText = "SELECT count(*) FROM activity_slices;";
        Assert.Equal(1L, command.ExecuteScalar());
        var writing = Task.Run(() =>
        {
            for (int i = 1; i <= 50; i++) writer.InsertSlice(Editor(i * 5_000, (i + 1) * 5_000));
        });
        for (int i = 0; i < 20; i++)
            Assert.InRange(viewer.QuerySlicesInRange(0, 300_000).Count, 1, 51);
        await writing;
        Assert.Equal(1L, command.ExecuteScalar());
        Assert.Equal(51, viewer.GetSliceCount());
        transaction.Commit();
    }

    [Fact]
    public void RealDatabaseToDayAndWeekThenReleaseAllFiles()
    {
        using var temp = new TempDirectory();
        var utc = TimeZoneInfo.Utc;
        var tuesday = new DateOnly(2026, 12, 29);
        static long Midnight(DateOnly date) =>
            new DateTimeOffset(date.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero).ToUnixTimeMilliseconds();
        long midnight = Midnight(tuesday);
        const string title = "日记 '草稿'";
        using (var db = new ScreenTimeDatabase(temp.DatabasePath))
        {
            db.UpsertAppMetadata(new("EDITOR.EXE", "旧名称", "旧路径", null, 1));
            Assert.Null(db.GetAllAppMetadata()["editor"].IconPath);
            db.UpsertAppMetadata(new("editor", "编辑器", @"C:\Editor.exe", "editor.png", 2));
            db.InsertSlice(Editor(midnight - 10_000, midnight + 20_000, title));
            db.InsertSlice(Editor(midnight + 20_000, midnight + 30_000, "资料"));
            db.InsertSlice(Editor(midnight + 30_000, midnight + 40_000, title));
            db.InsertSlice(Editor(midnight + 40_000, midnight + 41_000, "瞬间"));
        }
        using (var db = new ScreenTimeDatabase(temp.DatabasePath))
        {
            var apps = db.GetAllAppMetadata();
            Assert.Single(apps);
            Assert.Equal(4, db.GetSliceCount());
            Assert.Equal(new[] { tuesday, tuesday.AddDays(-1) }, db.GetRecordedDates(utc));
            IReadOnlyList<ActivityRecord> Query(DateOnly date) =>
                db.QuerySlicesInRange(Midnight(date), Midnight(date.AddDays(1)));
            var raw = Query(tuesday);
            Assert.Equal(midnight, raw[0].StartMs);
            Assert.Equal("editor", raw[0].ProcessName);
            var day = TimelineAggregator.BuildDayTimeline(tuesday, raw, apps, timeZone: utc);
            Assert.Equal(40_000, day.TotalActiveMs);
            var app = Assert.Single(day.AppRankings);
            Assert.Equal(("编辑器", "editor.png", 1), (app.DisplayName, app.IconPath, app.FilteredShortCount));
            Assert.Equal(new TitleUsageStat(title, 30_000, 2, .75), app.TitleBreakdown[0]);

            var week = TimelineAggregator.BuildWeekSummary(tuesday, Query, apps, timeZone: utc);
            Assert.Equal(7, week.Days.Count);
            Assert.Equal(10_000, week.Days[0].TotalActiveMs);
            Assert.Equal(50_000, week.TotalActiveMs);
            var weekly = Assert.Single(week.AppRankings);
            Assert.Equal(1, weekly.FilteredShortCount);
            Assert.Equal(new TitleUsageStat(title, 40_000, 2, .8), weekly.TitleBreakdown[0]);
            Assert.Equal(new TitleUsageStat("资料", 10_000, 1, .2), weekly.TitleBreakdown[1]);
        }
        Assert.False(File.Exists(temp.DatabasePath + "-wal"));
        Assert.False(File.Exists(temp.DatabasePath + "-shm"));
        File.Delete(temp.DatabasePath);
        Assert.False(File.Exists(temp.DatabasePath));
    }

    [Fact]
    public void CrossMidnightOverlappingSlicesAttributeConsistentlyInDayAndWeekViews()
    {
        using var temp = new TempDirectory();
        var utc = TimeZoneInfo.Utc;
        var monday = new DateOnly(2026, 12, 28);
        var tuesday = monday.AddDays(1);
        static long Midnight(DateOnly date) =>
            new DateTimeOffset(date.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero).ToUnixTimeMilliseconds();
        long mondayStart = Midnight(monday);
        long tuesdayStart = Midnight(tuesday);
        long wednesdayStart = Midnight(tuesday.AddDays(1));
        long weekEnd = Midnight(monday.AddDays(7));

        using var db = new ScreenTimeDatabase(temp.DatabasePath);
        // 故意先插入午夜开始的切片（较小 Id），再插入跨午夜更早开始的切片（较大 Id）。
        db.InsertSlice(new(0, "later.exe", "晚开始", @"C:\Later.exe", "晚窗口", tuesdayStart, tuesdayStart + 10_000));
        db.InsertSlice(new(0, "earlier.exe", "先开始", @"C:\Earlier.exe", "跨午夜窗口", tuesdayStart - 5_000, tuesdayStart + 10_000));
        // 同样覆盖周一跨周界午夜重叠场景。
        db.InsertSlice(new(0, "later.exe", "晚开始", @"C:\Later.exe", "周一晚窗口", mondayStart, mondayStart + 10_000));
        db.InsertSlice(new(0, "earlier.exe", "先开始", @"C:\Earlier.exe", "周界跨午夜窗口", mondayStart - 5_000, mondayStart + 10_000));

        var apps = db.GetAllAppMetadata();
        var tuesdayDay = TimelineAggregator.BuildDayTimeline(
            tuesday, db.QuerySlicesInRange(tuesdayStart, wednesdayStart), apps, timeZone: utc);
        var mondayDay = TimelineAggregator.BuildDayTimeline(
            monday, db.QuerySlicesInRange(mondayStart, tuesdayStart), apps, timeZone: utc);

        var weekSlices = db.QuerySlicesInRange(mondayStart, weekEnd);
        var week = TimelineAggregator.BuildWeekSummary(
            tuesday,
            day =>
            {
                long dStart = Midnight(day);
                long dEnd = Midnight(day.AddDays(1));
                return weekSlices.Where(s => s.StartMs < dEnd && s.EndMs > dStart).ToArray();
            },
            apps,
            timeZone: utc);

        Assert.Equal("earlier", Assert.Single(tuesdayDay.Slices).ProcessName);
        Assert.Equal(10_000, tuesdayDay.TotalActiveMs);
        Assert.Equal("earlier", Assert.Single(tuesdayDay.AppRankings).ProcessName);

        Assert.Equal("earlier", Assert.Single(week.Days[1].Slices).ProcessName);
        Assert.Equal(tuesdayDay.TotalActiveMs, week.Days[1].TotalActiveMs);
        Assert.Equal(tuesdayDay.AppRankings[0].ProcessName, Assert.Single(week.Days[1].AppRankings).ProcessName);

        Assert.Equal("earlier", mondayDay.Slices[0].ProcessName);
        Assert.Equal(15_000, mondayDay.TotalActiveMs);
        Assert.Equal(mondayDay.Slices[0].ProcessName, week.Days[0].Slices[0].ProcessName);
        Assert.Equal(mondayDay.TotalActiveMs, week.Days[0].TotalActiveMs);
    }
}
