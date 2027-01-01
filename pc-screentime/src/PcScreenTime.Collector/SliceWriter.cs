using Microsoft.Data.Sqlite;
using PcScreenTime.Core.Config;
using PcScreenTime.Core.Export;
using PcScreenTime.Core.Models;
using PcScreenTime.Core.Storage;

namespace PcScreenTime.Collector;

internal sealed class SliceWriter(ScreenTimeDatabase database)
{
    private const long MaxDuration = 10 * 60 * 1000;
    private readonly Queue<ActivityRecord> _pending = new();
    private ActivityRecord? _active;
    private long _confirmed;
    private long _lastNow;
    private const long LedgerInterval = 15 * 60 * 1000;
    private readonly HashSet<DateOnly> _dirtyDays = [];
    private long _nextSync;
    private bool _rollover;

    private static DateOnly LocalDay(long ms) =>
        DateOnly.FromDateTime(DateTimeOffset.FromUnixTimeMilliseconds(ms).LocalDateTime);

    private long ObserveClock(long now, long through)
    {
        through = Math.Min(now, through);
        if (_nextSync == 0 || now < _lastNow) _nextSync = now + LedgerInterval;
        if (_dirtyDays.Count > 0 && LocalDay(now) != LocalDay(_lastNow)) _rollover = true;
        if (now < _lastNow)
        {
            // 旧时钟上的确认点和未提交尾部不能越过回拨后的当前时刻。
            _confirmed = Math.Min(_confirmed, through);
            for (int i = _pending.Count; i > 0; i--)
            {
                var slice = _pending.Dequeue();
                if (slice.StartMs < now)
                    _pending.Enqueue(slice with { EndMs = Math.Min(slice.EndMs, now) });
            }
            if (_active != null && _active.StartMs > now)
                _active = _active with { StartMs = now, EndMs = now };
        }
        _lastNow = now;
        return through;
    }

    internal void Switch(AppMetadata? app, string title, long now, long lastInput)
    {
        lastInput = ObserveClock(now, lastInput);
        Close(now);
        Confirm(lastInput);
        SyncIfDue(now);
        if (app != null)
            _active = new(0, app.ProcessName, app.DisplayName, app.ExecutablePath, title, now, now);
    }

    internal void Checkpoint(long now, long confirmed)
    {
        confirmed = ObserveClock(now, confirmed);
        Split(now, confirmed);
        // 节流点尽量写到已确认的位置，不提前认领可能属于空闲的尾巴。
        if (now >= _nextSync && _active != null && confirmed > _active.StartMs)
        {
            _pending.Enqueue(_active with { EndMs = confirmed });
            _active = _active with { StartMs = confirmed };
        }
        Confirm(confirmed);
        SyncIfDue(now);
    }

    // 自动变化的标题可能落在事后判定的空闲区间。Core 只追加，暂留未被输入或豁免确认的尾段。
    private void Confirm(long through)
    {
        _confirmed = Math.Max(_confirmed, through);
        while (_pending.TryPeek(out var slice) && slice.EndMs <= _confirmed)
        {
            InsertWithRetry(slice);
            _pending.Dequeue();
        }
    }

    internal void Finish(long now, long? idleCutoff = null)
    {
        ObserveClock(now, idleCutoff ?? now);
        long end = now;
        if (idleCutoff is long lastInput)
        {
            // 自动改标题后，末次输入可能在队首。保留此前已确认的播放时长。
            long start = _pending.TryPeek(out var first) ? first.StartMs : _active?.StartMs ?? now;
            end = Math.Min(now, Math.Max(start, Math.Max(lastInput, _confirmed)));
        }
        Close(end);
        Confirm(end);
        if (_pending.TryPeek(out var tail) && tail.StartMs < end)
            InsertWithRetry(tail with { EndMs = end });
        _pending.Clear();
        _confirmed = _lastNow = 0;
    }

    private void InsertWithRetry(ActivityRecord slice)
    {
        for (int attempt = 0; ; attempt++)
        {
            try
            {
                if (database.InsertSlice(slice) > 0)
                {
                    // 以实际提交区间 [start, end) 为准。午夜前的尾段可能在次日才被确认。
                    var first = LocalDay(slice.StartMs);
                    var last = LocalDay(slice.EndMs - 1);
                    for (var day = first; day <= last; day = day.AddDays(1)) _dirtyDays.Add(day);
                    if (first != LocalDay(_lastNow)) _rollover = true;
                }
                return;
            }
            catch (SqliteException error) when (error.SqliteErrorCode is 5 or 6 && attempt < 4)
            {
                Thread.Sleep(25 << attempt);
            }
        }
    }

    private void SyncIfDue(long now)
    {
        if (_rollover || now >= _nextSync) FlushLedgers(now);
    }

    internal void FlushLedgers(long now)
    {
        _nextSync = now + LedgerInterval;
        _rollover = false;
        if (_dirtyDays.Count == 0) return;
        string root;
        try { root = SettingsStore.Load().DiaryVaultPath; }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            Program.LogFailure(error);
            return;
        }

        foreach (var date in _dirtyDays.Order().ToArray())
        {
            try
            {
                // 未绑定或须重绑时停止写盘，改绑后的历史补写由查看器显式触发。
                VaultLedgerSync.SyncBoundDay(database, root, date);
                _dirtyDays.Remove(date);
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or SqliteException)
            {
                // 单日失败留到下个刷新点重试，不能让仓库占用中断采集。
                Program.LogFailure(error);
            }
        }
    }

    private void Close(long end)
    {
        Split(end);
        if (_active != null && end > _active.StartMs)
            _pending.Enqueue(_active with { EndMs = end });
        _active = null;
    }

    private void Split(long now, long? confirmed = null)
    {
        while (_active != null)
        {
            var start = DateTimeOffset.FromUnixTimeMilliseconds(_active.StartMs).LocalDateTime;
            long midnight = new DateTimeOffset(start.Date.AddDays(1)).ToUnixTimeMilliseconds();
            long boundary = Math.Min(midnight, _active.StartMs + MaxDuration);
            if (boundary > now) break;
            // 到刷盘点时即使尚在等待空闲判定，也先落盘已确认的部分。
            if (confirmed is long through && through > _active.StartMs && through < boundary)
            {
                _pending.Enqueue(_active with { EndMs = through });
                _active = _active with { StartMs = through };
            }
            _pending.Enqueue(_active with { EndMs = boundary });
            _active = _active with { StartMs = boundary };
        }
    }
}
