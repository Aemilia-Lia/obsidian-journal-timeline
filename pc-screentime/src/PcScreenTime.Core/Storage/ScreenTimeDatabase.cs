using Microsoft.Data.Sqlite;
using PcScreenTime.Core.Config;
using PcScreenTime.Core.Models;
using static PcScreenTime.Core.Models.ActivityRecord;

namespace PcScreenTime.Core.Storage;

public sealed class ScreenTimeDatabase : IDisposable
{
    // 采集器与小窗各持有独立 WAL 连接。只串行化同一实例的访问，关闭时不留池化句柄。
    private readonly SqliteConnection _connection;
    private readonly Lock _gate = new();

    public ScreenTimeDatabase(string? dbPath = null)
    {
        string path = Path.GetFullPath(dbPath ?? AppPaths.GetDatabasePath());
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        _connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = path,
            Pooling = false,
            DefaultTimeout = 5
        }.ToString());

        try
        {
            _connection.Open();
            using var command = Command("""
                PRAGMA journal_mode=WAL;
                PRAGMA synchronous=NORMAL;
                PRAGMA busy_timeout=5000;
                CREATE TABLE IF NOT EXISTS activity_slices (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    process_name TEXT NOT NULL,
                    display_name TEXT NOT NULL,
                    executable_path TEXT NOT NULL,
                    window_title TEXT NOT NULL,
                    start_ms INTEGER NOT NULL,
                    end_ms INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_slices_start ON activity_slices(start_ms);
                CREATE INDEX IF NOT EXISTS idx_slices_end ON activity_slices(end_ms);
                CREATE TABLE IF NOT EXISTS app_metadata (
                    process_name TEXT PRIMARY KEY,
                    display_name TEXT NOT NULL,
                    executable_path TEXT NOT NULL,
                    icon_path TEXT,
                    updated_at_ms INTEGER NOT NULL
                );
                """);
            command.ExecuteNonQuery();
        }
        catch
        {
            _connection.Dispose();
            throw;
        }
    }

    private SqliteCommand Command(string sql)
    {
        var command = _connection.CreateCommand();
        command.CommandText = sql;
        return command;
    }

    public long InsertSlice(ActivityRecord slice)
    {
        if (slice.EndMs <= slice.StartMs) return 0;
        lock (_gate)
        {
            using var command = Command("""
                INSERT INTO activity_slices
                    (process_name, display_name, executable_path, window_title, start_ms, end_ms)
                VALUES ($name, $display, $path, $title, $start, $end)
                RETURNING id;
                """);
            command.Parameters.AddWithValue("$name", NormalizeProcessName(slice.ProcessName));
            command.Parameters.AddWithValue("$display", slice.DisplayName);
            command.Parameters.AddWithValue("$path", slice.ExecutablePath);
            command.Parameters.AddWithValue("$title", slice.WindowTitle);
            command.Parameters.AddWithValue("$start", slice.StartMs);
            command.Parameters.AddWithValue("$end", slice.EndMs);
            return (long)command.ExecuteScalar()!;
        }
    }

    public void UpsertAppMetadata(AppMetadata metadata)
    {
        lock (_gate)
        {
            using var command = Command("""
                INSERT INTO app_metadata (process_name, display_name, executable_path, icon_path, updated_at_ms)
                VALUES ($name, $display, $path, $icon, $update)
                ON CONFLICT(process_name) DO UPDATE SET
                    display_name = excluded.display_name,
                    executable_path = excluded.executable_path,
                    icon_path = excluded.icon_path,
                    updated_at_ms = excluded.updated_at_ms;
                """);
            command.Parameters.AddWithValue("$name", NormalizeProcessName(metadata.ProcessName));
            command.Parameters.AddWithValue("$display", metadata.DisplayName);
            command.Parameters.AddWithValue("$path", metadata.ExecutablePath);
            command.Parameters.AddWithValue("$icon", (object?)metadata.IconPath ?? DBNull.Value);
            command.Parameters.AddWithValue("$update", metadata.UpdatedAtMs);
            command.ExecuteNonQuery();
        }
    }

    public IReadOnlyDictionary<string, AppMetadata> GetAllAppMetadata()
    {
        lock (_gate)
        {
            using var command = Command("""
                SELECT process_name, display_name, executable_path, icon_path, updated_at_ms
                FROM app_metadata;
                """);
            using var reader = command.ExecuteReader();
            var apps = new Dictionary<string, AppMetadata>(StringComparer.OrdinalIgnoreCase);
            while (reader.Read())
            {
                var name = reader.GetString(0);
                apps[name] = new(name, reader.GetString(1), reader.GetString(2),
                    reader.IsDBNull(3) ? null : reader.GetString(3), reader.GetInt64(4));
            }
            return apps;
        }
    }

    public IReadOnlyList<ActivityRecord> QuerySlicesInRange(long rangeStartMs, long rangeEndMs)
    {
        if (rangeEndMs <= rangeStartMs) return [];
        lock (_gate)
        {
            using var command = Command("""
                SELECT id, process_name, display_name, executable_path, window_title,
                       max(start_ms, $start), min(end_ms, $end)
                FROM activity_slices
                WHERE start_ms < $end AND end_ms > $start
                ORDER BY activity_slices.start_ms ASC, activity_slices.id ASC;
                """);
            command.Parameters.AddWithValue("$start", rangeStartMs);
            command.Parameters.AddWithValue("$end", rangeEndMs);
            using var reader = command.ExecuteReader();
            var slices = new List<ActivityRecord>();
            while (reader.Read())
                slices.Add(new(reader.GetInt64(0), reader.GetString(1), reader.GetString(2),
                    reader.GetString(3), reader.GetString(4), reader.GetInt64(5), reader.GetInt64(6)));
            return slices;
        }
    }

    public IReadOnlyList<DateOnly> GetRecordedDates(TimeZoneInfo? timeZone = null)
    {
        var zone = timeZone ?? TimeZoneInfo.Local;
        DateOnly LocalDate(long ms) => DateOnly.FromDateTime(
            TimeZoneInfo.ConvertTime(DateTimeOffset.FromUnixTimeMilliseconds(ms), zone).DateTime);

        lock (_gate)
        {
            using var command = Command("SELECT start_ms, end_ms FROM activity_slices;");
            using var reader = command.ExecuteReader();
            var dates = new HashSet<DateOnly>();
            while (reader.Read())
            {
                // 右端开区间，恰好在午夜结束的切片不产生次日记录。
                var last = LocalDate(reader.GetInt64(1) - 1);
                var first = LocalDate(reader.GetInt64(0));
                for (int day = first.DayNumber; day <= last.DayNumber; day++)
                    dates.Add(DateOnly.FromDayNumber(day));
            }
            return dates.OrderDescending().ToArray();
        }
    }

    public int GetSliceCount()
    {
        lock (_gate)
        {
            using var command = Command("SELECT count(*) FROM activity_slices;");
            return Convert.ToInt32(command.ExecuteScalar());
        }
    }

    public void Dispose()
    {
        lock (_gate) _connection.Dispose();
    }
}
