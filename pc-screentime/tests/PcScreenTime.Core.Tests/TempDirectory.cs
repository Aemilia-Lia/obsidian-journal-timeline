namespace PcScreenTime.Core.Tests;

internal sealed class TempDirectory : IDisposable
{
    private readonly DirectoryInfo _directory = Directory.CreateTempSubdirectory("PcScreenTime-");
    public string Root => _directory.FullName;
    public string DatabasePath => Path.Combine(Root, "data", "test.db");
    public void Dispose() => _directory.Delete(recursive: true);
}
