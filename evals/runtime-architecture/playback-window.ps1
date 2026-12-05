param(
    [Parameter(Mandatory)][string]$Video,
    [Parameter(Mandatory)][string]$Run,
    [int]$Left,
    [int]$Top
)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class FixtureWindow {
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after,
        int x, int y, int w, int hgt, uint flags);
}
"@
$null = [FixtureWindow]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))
Add-Type -AssemblyName PresentationFramework
$window = [Windows.Window]::new()
$window.WindowStyle = 'None'
$window.ResizeMode = 'NoResize'
$window.ShowInTaskbar = $false
$window.ShowActivated = $false
$window.WindowStartupLocation = 'Manual'
$window.Background = 'Black'
$panel = [Windows.Controls.Grid]::new()
$videoElement = [Windows.Controls.MediaElement]::new()
$videoElement.LoadedBehavior = 'Manual'
$videoElement.UnloadedBehavior = 'Manual'
$videoElement.Stretch = 'Fill'
$videoElement.IsMuted = $true
$overlay = [Windows.Controls.TextBlock]::new()
$overlay.HorizontalAlignment = 'Center'
$overlay.VerticalAlignment = 'Top'
$overlay.Foreground = 'White'
$overlay.Background = 'Black'
$overlay.FontSize = 24
$null = $panel.Children.Add($videoElement)
$null = $panel.Children.Add($overlay)
$window.Content = $panel
$hwnd = ([Windows.Interop.WindowInteropHelper]::new($window)).EnsureHandle()
function Set-FixtureBounds {
    if (![FixtureWindow]::SetWindowPos($hwnd, [IntPtr]::new(-1), $Left, $Top, 1280, 720, 16)) {
        throw 'Could not place the test window'
    }
}
Set-FixtureBounds
$window.add_ContentRendered({ Set-FixtureBounds })
$clock = [Diagnostics.Stopwatch]::StartNew()
$events = [IO.StreamWriter]::new((Join-Path $Run 'clock.jsonl'))
$events.AutoFlush = $true
$script:shown = -1
$script:pending = -1
$script:ended = $false
$videoElement.add_MediaEnded({ $script:ended = $true })
$videoElement.add_MediaFailed({ $script:ended = $true })
$tick = [Windows.Threading.DispatcherTimer]::new()
$tick.Interval = [TimeSpan]::FromMilliseconds(30)
$tick.add_Tick({
    if ($clock.Elapsed.TotalSeconds -gt 55 -or (Test-Path -LiteralPath "$Run/quit")) {
        $tick.Stop()
        $videoElement.Close()
        $window.Close()
        return
    }
    $pos = $videoElement.Position.TotalMilliseconds
    # Acknowledge one dispatcher tick after applying the label.
    $script:shown = $script:pending
    $row = @{stageMs=$pos; hwnd=$hwnd.ToInt64(); shown=$script:shown; ended=$script:ended;
             width=$videoElement.NaturalVideoWidth; utc=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()}
    $events.WriteLine(($row | ConvertTo-Json -Compress))
    if (Test-Path -LiteralPath "$Run/translation.json") {
        $file = [IO.File]::Open("$Run/translation.json", 'Open', 'Read', [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete)
        $reader = [IO.StreamReader]::new($file)
        try { $cue = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
        if ($cue.id -ne $script:pending) { $overlay.Text = $cue.text; $script:pending = $cue.id }
    }
})
$window.add_Closed({ [Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown() })
try {
    $window.Show()
    $videoElement.Source = [uri]::new($Video)
    $videoElement.Play()
    $tick.Start()
    [Windows.Threading.Dispatcher]::Run()
} finally { $events.Dispose() }
