using System.Diagnostics;
using System.Windows;

namespace PcScreenTime.Viewer.Services;

public static class WindowBoundsHelper
{
    public static void ClampToWorkArea(Window window)
    {
        var workArea = SystemParameters.WorkArea;
        if (workArea.Width <= 0 || workArea.Height <= 0)
            return;

        if (window.Width > workArea.Width)
        {
            window.MinWidth = Math.Min(window.MinWidth, workArea.Width);
            window.Width = workArea.Width;
        }

        if (window.Height > workArea.Height)
        {
            window.MinHeight = Math.Min(window.MinHeight, workArea.Height);
            window.Height = workArea.Height;
        }

        if (double.IsNaN(window.Left) || window.Left < workArea.Left)
            window.Left = workArea.Left;
        else if (window.Left + window.Width > workArea.Right)
            window.Left = Math.Max(workArea.Left, workArea.Right - window.Width);

        if (double.IsNaN(window.Top) || window.Top < workArea.Top)
            window.Top = workArea.Top;
        else if (window.Top + window.Height > workArea.Bottom)
            window.Top = Math.Max(workArea.Top, workArea.Bottom - window.Height);
    }

    public static bool OpenObsidianToday()
    {
        try
        {
            using var _ = Process.Start(new ProcessStartInfo("obsidian://journal-today")
            {
                UseShellExecute = true
            });
            return true;
        }
        catch
        {
            return false;
        }
    }
}
