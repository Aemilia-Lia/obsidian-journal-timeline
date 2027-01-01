using System.Windows.Media;
using PcScreenTime.Core.Export;

namespace PcScreenTime.Viewer.Services;

public static class ColorPalette
{
    private static readonly Color[] AccentColors =
    [
        Color.FromRgb(0x25, 0x63, 0xEB), // Blue
        Color.FromRgb(0x0F, 0x76, 0x6E), // Teal
        Color.FromRgb(0x7C, 0x3A, 0xED), // Violet
        Color.FromRgb(0xD9, 0x77, 0x06), // Amber
        Color.FromRgb(0x08, 0x91, 0xB2), // Cyan
        Color.FromRgb(0xDB, 0x27, 0x77), // Pink
        Color.FromRgb(0x4F, 0x46, 0xE5), // Indigo
        Color.FromRgb(0x05, 0x96, 0x69), // Emerald
        Color.FromRgb(0xEA, 0x58, 0x0C), // Orange
        Color.FromRgb(0x02, 0x84, 0xC7), // Sky
        Color.FromRgb(0x93, 0x33, 0xEA), // Purple
        Color.FromRgb(0x65, 0xA3, 0x0D)  // Lime
    ];

    private static readonly SolidColorBrush[] AccentBrushes = AccentColors
        .Select(c =>
        {
            var brush = new SolidColorBrush(c);
            brush.Freeze();
            return brush;
        })
        .ToArray();

    private static readonly SolidColorBrush[] SoftBrushes = AccentColors
        .Select(c =>
        {
            var soft = Color.FromArgb(0x22, c.R, c.G, c.B);
            var brush = new SolidColorBrush(soft);
            brush.Freeze();
            return brush;
        })
        .ToArray();

    private static int GetIndex(string processName)
    {
        if (string.IsNullOrWhiteSpace(processName)) return 0;
        unchecked
        {
            uint hash = 2166136261u;
            foreach (char ch in processName.Trim().ToLowerInvariant())
            {
                hash ^= ch;
                hash *= 16777619u;
            }
            return (int)(hash % (uint)AccentColors.Length);
        }
    }

    public static Color ParseDisplayColor(string? color) =>
        (Color)ColorConverter.ConvertFromString(SharedVaultConfig.ToDisplayRgbHex(color));

    public static SolidColorBrush CategoryBrush(SharedVaultConfig config, DiaryCategory? category, string processName)
    {
        if (category == null && config.Categories.Count == 0) return GetBrush(processName);
        var brush = new SolidColorBrush(ParseDisplayColor(category?.Color));
        brush.Freeze();
        return brush;
    }

    public static Color GetColor(string processName) => AccentColors[GetIndex(processName)];

    public static SolidColorBrush GetBrush(string processName) => AccentBrushes[GetIndex(processName)];

    public static SolidColorBrush GetSoftBrush(string processName) => SoftBrushes[GetIndex(processName)];
}
