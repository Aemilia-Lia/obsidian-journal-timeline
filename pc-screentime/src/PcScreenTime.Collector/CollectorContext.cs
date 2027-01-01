using Microsoft.Win32;
using PcScreenTime.Core.Config;
using PcScreenTime.Core.Models;
using PcScreenTime.Core.Storage;
using Timer = System.Windows.Forms.Timer;

namespace PcScreenTime.Collector;

internal sealed class CollectorContext : ApplicationContext
{
    [Flags]
    private enum Block { None = 0, Paused = 1, Locked = 2, Disconnected = 4, Suspended = 8, ScreenOff = 16 }

    private const int TickMs = 15_000;
    private readonly Timer _timer = new() { Interval = TickMs };
    private readonly DisplayWindow _window;
    private readonly AppCatalog _catalog;
    internal SliceWriter Writer { get; }
    private readonly EventWaitHandle? _stopEvent;
    private RegisteredWaitHandle? _stopWait;
    private ForegroundWatcher? _watcher;
    private TrayMenu? _tray;
    private Timer? _deadline;
    private Block _blocks;
    private bool _idle;
    private volatile bool _stopped;
    private long _idleSince;
    private nint _hwnd;
    private string _title = "";
    private AppMetadata? _app;

    internal string ProbeResult { get; private set; } = "";
    private static long Now => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    internal CollectorContext(ScreenTimeDatabase db, EventWaitHandle? stopEvent = null)
    {
        Writer = new(db);
        _catalog = new(db);
        _window = new(off => SetBlock(Block.ScreenOff, off));
        _stopEvent = stopEvent;
    }

    internal void Start(int? smokeSeconds)
    {
        _window.Register();
        if (_stopEvent != null)
        {
            _stopWait = ThreadPool.RegisterWaitForSingleObject(
                _stopEvent,
                OnStopSignal,
                state: null,
                millisecondsTimeOutInterval: Timeout.Infinite,
                executeOnlyOnce: true);
        }
        _watcher = new(OnWindow);
        SystemEvents.SessionSwitch += OnSession;
        SystemEvents.PowerModeChanged += OnPower;
        SystemEvents.SessionEnding += OnEnding;
        Application.ApplicationExit += OnExit;
        _timer.Tick += OnTick;
        _timer.Start();
        Sample(Now);

        if (smokeSeconds is int seconds)
        {
            bool meter = AudioMeter.TryGetPeak(out float peak);
            ProbeResult = $"idleMs={ForegroundWatcher.IdleMilliseconds()} fullscreen={Fullscreen()} meter={meter} audio={peak > 0.001f}";
            _deadline = new() { Interval = seconds * 1000 };
            _deadline.Tick += (_, _) => Quit();
            _deadline.Start();
        }
        else
        {
            _tray = new(paused => SetBlock(Block.Paused, paused), Quit);
        }
    }

    private void OnWindow(nint hwnd, bool titleOnly)
    {
        if (_stopped || _blocks != Block.None) return;
        if (titleOnly && (_idle || hwnd != _hwnd)) return;
        if (_idle && hwnd == _hwnd) return;
        Update(hwnd, Now);
    }

    private void Sample(long start)
    {
        if (!_stopped && _blocks == Block.None) Update(ForegroundWatcher.GetForegroundWindow(), start);
    }

    private void Update(nint hwnd, long start)
    {
        string title = hwnd == 0 ? "" : ForegroundWatcher.Title(hwnd);
        if (!_idle && hwnd == _hwnd && title == _title && _app != null) return;
        var cutoff = ResolveActiveCutoff(Now, ForegroundWatcher.IdleMilliseconds());
        if (cutoff.IdleSince.HasValue) EnterIdle(start, cutoff.IdleSince.Value);
        var app = hwnd == 0 ? null : hwnd == _hwnd && _app != null ? _app : _catalog.Resolve(hwnd, start);
        // 无输入的自动切窗不能恢复采集，除非新窗口本身符合全屏豁免。
        if (cutoff.IdleSince.HasValue)
        {
            (_hwnd, _title, _app) = (hwnd, title, app);
            if (!cutoff.ExemptFullscreen || !Fullscreen()) return;
        }
        Writer.Switch(app, title, start, cutoff.Confirmed);
        (_hwnd, _title, _app, _idle) = (hwnd, title, app, false);
    }

    private bool Fullscreen() => _app != null && ForegroundWatcher.CoversScreen(_hwnd, _app.ProcessName, _title);

    private (long? IdleSince, long Confirmed, bool ExemptFullscreen) ResolveActiveCutoff(long now, long idleMs)
    {
        long lastInput = now - idleMs;
        // 有效阈值最短为一秒，避免键入时每次标题变更都读取配置。
        if (idleMs < 1000) return (null, lastInput, false);
        var settings = SettingsStore.Load();
        int timeout = settings.IdleTimeoutSeconds > 0 ? settings.IdleTimeoutSeconds : 300;
        if (idleMs < timeout * 1000L) return (null, lastInput, false);
        if ((settings.ExemptFullscreen && Fullscreen()) ||
            (settings.ExemptAudioPlayback && AudioMeter.IsPlaying()))
            return (null, now, false);
        return (lastInput, lastInput, settings.ExemptFullscreen);
    }

    private void EnterIdle(long now, long lastInput)
    {
        Writer.Finish(now, lastInput);
        Writer.FlushLedgers(now);
        _idleSince = now;
        _idle = true;
    }

    private void FinishActive(long now)
    {
        var idleSince = _idle ? null : ResolveActiveCutoff(now, ForegroundWatcher.IdleMilliseconds()).IdleSince;
        Writer.Finish(now, idleSince);
        Writer.FlushLedgers(now);
    }

    private void OnTick(object? sender, EventArgs e)
    {
        if (_stopped || _blocks != Block.None) return;
        long now = Now;
        long idleMs = ForegroundWatcher.IdleMilliseconds();
        if (_idle)
        {
            long lastInput = now - idleMs;
            if (idleMs < TickMs || lastInput > _idleSince) Sample(Math.Max(_idleSince, lastInput));
            return;
        }

        var cutoff = ResolveActiveCutoff(now, idleMs);
        if (cutoff.IdleSince is long since) EnterIdle(now, since);
        else Writer.Checkpoint(now, cutoff.Confirmed);
    }

    // 硬暂停彼此独立。亮屏、解锁和唤醒的通知顺序并不固定。
    private void SetBlock(Block reason, bool blocked)
    {
        if (_stopped) return;
        Block previous = _blocks;
        _blocks = blocked ? previous | reason : previous & ~reason;
        if (_blocks == previous) return;
        if (previous == Block.None)
        {
            FinishActive(Now);
            (_hwnd, _title, _app, _idle) = (0, "", null, false);
        }
        else if (_blocks == Block.None) Sample(Now);
    }

    private void OnSession(object sender, SessionSwitchEventArgs e) => Dispatch(() =>
    {
        switch (e.Reason)
        {
            case SessionSwitchReason.SessionLock: SetBlock(Block.Locked, true); break;
            case SessionSwitchReason.SessionUnlock: SetBlock(Block.Locked, false); break;
            case SessionSwitchReason.ConsoleDisconnect:
            case SessionSwitchReason.RemoteDisconnect: SetBlock(Block.Disconnected, true); break;
            case SessionSwitchReason.ConsoleConnect:
            case SessionSwitchReason.RemoteConnect: SetBlock(Block.Disconnected, false); break;
        }
    });

    private void OnPower(object sender, PowerModeChangedEventArgs e)
    {
        if (e.Mode is PowerModes.Suspend or PowerModes.Resume)
            Dispatch(() => SetBlock(Block.Suspended, e.Mode == PowerModes.Suspend));
    }

    private void OnEnding(object sender, SessionEndingEventArgs e) => Dispatch(Quit);
    private void OnExit(object? sender, EventArgs e) => Stop();

    private void OnStopSignal(object? state, bool timedOut)
    {
        if (timedOut || _stopped) return;
        try
        {
            if (_window.IsDisposed || !_window.IsHandleCreated) return;
            if (_window.InvokeRequired) _window.BeginInvoke(Quit);
            else Quit();
        }
        catch (ObjectDisposedException) { }
        catch (InvalidOperationException) { }
    }

    private void Dispatch(Action action)
    {
        if (_stopped) return;
        if (_window.InvokeRequired) _window.Invoke(action);
        else action();
    }

    private void Quit()
    {
        Stop();
        ExitThread();
    }

    internal void Stop()
    {
        if (_stopped) return;
        _stopped = true;
        try
        {
            FinishActive(Now);
        }
        finally
        {
            SystemEvents.SessionSwitch -= OnSession;
            SystemEvents.PowerModeChanged -= OnPower;
            SystemEvents.SessionEnding -= OnEnding;
            Application.ApplicationExit -= OnExit;
            _stopWait?.Unregister(null);
            _stopWait = null;
            _timer.Dispose();
            _deadline?.Dispose();
            _watcher?.Dispose();
            _tray?.Dispose();
            _window.Dispose();
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) Stop();
        base.Dispose(disposing);
    }
}
