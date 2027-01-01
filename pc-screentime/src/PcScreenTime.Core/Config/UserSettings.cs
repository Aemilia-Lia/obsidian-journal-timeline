namespace PcScreenTime.Core.Config;

public sealed class UserSettings
{
    public int IdleTimeoutSeconds { get; set; } = 300;
    public bool ExemptFullscreen { get; set; } = true;
    public bool ExemptAudioPlayback { get; set; } = true;
    public int MinSliceDurationMs { get; set; } = 3_000;
    public bool HideSystemShell { get; set; } = true;
    public int SessionMergeGapMs { get; set; } = 180_000;
    [System.Diagnostics.CodeAnalysis.AllowNull]
    public string DiaryVaultPath { get; set => field = value ?? ""; } = "";
}
