using PcScreenTime.Core.Config;
using PcScreenTime.Core.Storage;

namespace PcScreenTime.Collector;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        if (string.Equals(args.FirstOrDefault(), "--stop", StringComparison.OrdinalIgnoreCase))
        {
            try
            {
                return SignalStop();
            }
            catch (Exception error)
            {
                LogFailure(error);
                return 1;
            }
        }

        bool smoke = args.FirstOrDefault() == "--smoke";
        int seconds = args.Length > 1 && int.TryParse(args[1], out int value)
            && value is > 0 and <= int.MaxValue / 1000 ? value : 2;
        try
        {
            using var instance = new Mutex(false, AppPaths.CollectorMutexName(), out bool created);
            if (!created) return 0;

            using var stopEvent = new EventWaitHandle(false, EventResetMode.ManualReset, AppPaths.StopEventName());
            stopEvent.Reset();

            string pidFile = Path.Combine(AppPaths.GetLogsDirectory(), "collector.pid");
            TryWritePid(pidFile);
            try
            {
                ApplicationConfiguration.Initialize();
                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
                using var db = new ScreenTimeDatabase();
                int before = smoke ? db.GetSliceCount() : 0;
                long started = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                using var context = new CollectorContext(db, stopEvent);
                context.Start(smoke ? seconds : null);
                Application.Run(context);
                context.Stop();
                if (smoke)
                {
                    int added = db.GetSliceCount() - before;
                    var slices = db.QuerySlicesInRange(started, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                    long duration = slices.Sum(slice => slice.DurationMs);
                    File.WriteAllText(Path.Combine(AppPaths.GetLogsDirectory(), "smoke.log"),
                        $"seconds={seconds} slices={added} durationMs={duration} apps={db.GetAllAppMetadata().Count} {context.ProbeResult}\n");
                    if (added == 0 || duration <= 0) return 2;
                }
                return 0;
            }
            finally
            {
                TryDeletePid(pidFile);
            }
        }
        catch (Exception error)
        {
            LogFailure(error, smoke ? "smoke.log" : "collector.log");
            return 1;
        }
    }

    private static int SignalStop()
    {
        if (EventWaitHandle.TryOpenExisting(AppPaths.StopEventName(), out var stopEvent))
        {
            using (stopEvent)
            {
                stopEvent.Set();
            }
        }
        return 0;
    }

    private static void TryWritePid(string path)
    {
        try { File.WriteAllText(path, Environment.ProcessId.ToString()); }
        catch (Exception) { /* PID 文件仅用于定向优雅停止，写入失败不影响采集。 */ }
    }

    private static void TryDeletePid(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); }
        catch (Exception) { /* 退出阶段清理失败可忽略。 */ }
    }

    internal static void LogFailure(Exception error, string file = "collector.log")
    {
        try
        {
            File.AppendAllText(Path.Combine(AppPaths.GetLogsDirectory(), file),
                $"{DateTimeOffset.Now:O} {error.GetType().Name} {error.HResult} {error.TargetSite?.Name}\n");
        }
        catch (Exception) { /* 日志目录不可写时仍须静默退出。 */ }
    }
}
