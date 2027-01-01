using System.Diagnostics;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using Microsoft.Win32;
using PcScreenTime.Core.Config;

namespace PcScreenTime.Collector;

internal sealed class TrayMenu : IDisposable
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string StartupValue = "PcScreenTimeCollector";
    private const string Viewer = "PcScreenTime.Viewer.exe";
    private readonly ContextMenuStrip _menu = new();
    private readonly Icon _icon = DrawIcon(SystemInformation.SmallIconSize.Width > 16 ? 32 : 16);
    private readonly NotifyIcon _tray;
    private long _lastClick = -10000;

    internal TrayMenu(Action<bool> pause, Action quit)
    {
        _tray = new() { Icon = _icon, Text = "电脑屏幕时间", ContextMenuStrip = _menu };
        _tray.MouseClick += OnClick;
        _tray.MouseDoubleClick += OnClick;
        _menu.Items.Add("打开屏幕时间小窗", null, (_, _) => Try(OpenViewer));
        var pauseItem = new ToolStripMenuItem("暂停采集");
        bool paused = false;
        pauseItem.Click += (_, _) =>
        {
            paused = !paused;
            pause(paused);
            pauseItem.Text = paused ? "恢复采集" : "暂停采集";
            _tray.Text = paused ? "电脑屏幕时间（已暂停）" : "电脑屏幕时间";
        };
        _menu.Items.Add(pauseItem);
        var startup = new ToolStripMenuItem("开机自启");
        _menu.Opening += (_, _) => Try(() =>
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKey);
            startup.Checked = key?.GetValue(StartupValue) is string command && command.Length > 0;
        });
        startup.Click += (_, _) => Try(() =>
        {
            using var key = Registry.CurrentUser.CreateSubKey(RunKey);
            if (startup.Checked) key.DeleteValue(StartupValue, false);
            else key.SetValue(StartupValue, $"\"{Application.ExecutablePath}\"", RegistryValueKind.String);
            startup.Checked = !startup.Checked;
        });
        _menu.Items.Add(startup);
        _menu.Items.Add("打开数据目录", null, (_, _) => Try(() => Open(AppPaths.GetDataDirectory())));
        _menu.Items.Add(new ToolStripSeparator());
        _menu.Items.Add("退出", null, (_, _) => quit());
        _tray.Visible = true;
    }

    private void OnClick(object? sender, MouseEventArgs e)
    {
        long now = Environment.TickCount64;
        if (e.Button != MouseButtons.Left || now - _lastClick <= SystemInformation.DoubleClickTime) return;
        _lastClick = now;
        Try(OpenViewer);
    }

    private void Try(Action action)
    {
        try { action(); }
        catch (Exception error)
        {
            Program.LogFailure(error);
            _tray.ShowBalloonTip(3000, "电脑屏幕时间", "操作失败，请检查文件或访问权限。", ToolTipIcon.Warning);
        }
    }

    private void OpenViewer()
    {
        var current = new DirectoryInfo(AppContext.BaseDirectory);
        string file = Path.Combine(current.FullName, Viewer);
        if (!File.Exists(file))
        {
            // 保留 bin 之后的配置、目标框架以及可选的运行时标识目录。
            for (var dir = current; dir?.Parent?.Parent != null; dir = dir.Parent)
            {
                if (!dir.Name.Equals("bin", StringComparison.OrdinalIgnoreCase)
                    || dir.Parent.Name != "PcScreenTime.Collector") continue;
                file = Path.Combine(dir.Parent.Parent.FullName, "PcScreenTime.Viewer", "bin",
                    Path.GetRelativePath(dir.FullName, current.FullName), Viewer);
                break;
            }
        }

        if (File.Exists(file)) Open(file);
        else _tray.ShowBalloonTip(3000, "电脑屏幕时间", "找不到屏幕时间小窗，请检查小窗是否已安装或编译。", ToolTipIcon.Info);
    }

    private static void Open(string path)
    {
        using var child = Process.Start(new ProcessStartInfo(path) { UseShellExecute = true });
    }

    private static Icon DrawIcon(int size)
    {
        using var bitmap = new Bitmap(size, size);
        using (var g = Graphics.FromImage(bitmap))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.ScaleTransform(size / 16f, size / 16f);
            using var face = new SolidBrush(Color.FromArgb(22, 110, 177));
            using var rim = new Pen(Color.FromArgb(183, 238, 255), 1);
            using var hands = new Pen(Color.White, 1.7f) { StartCap = LineCap.Round, EndCap = LineCap.Round };
            g.FillEllipse(face, 1, 1, 14, 14);
            g.DrawEllipse(rim, 1, 1, 14, 14);
            g.DrawLines(hands, new PointF[] { new(8, 4), new(8, 8), new(11, 10) });
        }
        nint handle = bitmap.GetHicon();
        try
        {
            using var borrowed = Icon.FromHandle(handle);
            return (Icon)borrowed.Clone();
        }
        finally { DestroyIcon(handle); }
    }

    [DllImport("user32.dll")]
    private static extern bool DestroyIcon(nint icon);

    public void Dispose()
    {
        _tray.Visible = false;
        _tray.Dispose();
        _menu.Dispose();
        _icon.Dispose();
    }
}
