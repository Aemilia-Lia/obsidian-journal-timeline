using System.IO;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace PcScreenTime.Viewer.Services;

public sealed class IconCache
{
    private readonly Dictionary<string, (long Ticks, ImageSource? Image)> _cache = new(StringComparer.OrdinalIgnoreCase);

    public ImageSource? Load(string? iconPath)
    {
        if (string.IsNullOrWhiteSpace(iconPath))
            return null;

        try
        {
            if (!File.Exists(iconPath))
                return null;

            long ticks = File.GetLastWriteTimeUtc(iconPath).Ticks;
            if (_cache.TryGetValue(iconPath, out var entry) && entry.Ticks == ticks)
                return entry.Image;

            using var fileStream = new FileStream(
                iconPath,
                FileMode.Open,
                FileAccess.Read,
                FileShare.ReadWrite | FileShare.Delete);

            using var memory = new MemoryStream();
            fileStream.CopyTo(memory);
            memory.Position = 0;

            var bitmap = new BitmapImage();
            bitmap.BeginInit();
            bitmap.CacheOption = BitmapCacheOption.OnLoad;
            bitmap.DecodePixelWidth = 64;
            bitmap.StreamSource = memory;
            bitmap.EndInit();
            bitmap.Freeze();

            _cache[iconPath] = (ticks, bitmap);
            return bitmap;
        }
        catch
        {
            return null;
        }
    }

    public void Clear() => _cache.Clear();
}
