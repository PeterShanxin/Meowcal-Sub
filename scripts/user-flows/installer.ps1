# Captures every page of the released installer in Chinese and English.
#
#   pwsh -NoProfile -File scripts/user-flows/installer.ps1 -Setup <setup.exe> -Out <directory>
#
# This installs the app, so run it on a disposable machine such as a CI runner.
param(
    [Parameter(Mandatory)][string]$Setup,
    [Parameter(Mandatory)][string]$Out
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class Native {
    public delegate bool EnumProc(IntPtr window, IntPtr state);
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr state);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc callback, IntPtr state);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr dialog, int id);
    [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr first, IntPtr second);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr index, StringBuilder text);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr first, IntPtr second);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr context, uint flags);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out Rect value, int size);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect value);

    static string Text(IntPtr window) { var text = new StringBuilder(512); GetWindowText(window, text, 512); return text.ToString(); }

    public static List<IntPtr> Dialogs(int owner) {
        var found = new List<IntPtr>();
        EnumWindows((window, state) => {
            var name = new StringBuilder(64);
            GetClassName(window, name, 64);
            uint process;
            GetWindowThreadProcessId(window, out process);
            if (IsWindowVisible(window) && process == owner && name.ToString() == "#32770") found.Add(window);
            return true;
        }, IntPtr.Zero);
        return found;
    }

    // Selects the first entry of a list box that matches, and returns its text.
    public static string Choose(IntPtr list, string pattern) {
        var count = (int)SendMessage(list, 0x0146, IntPtr.Zero, IntPtr.Zero);
        for (var index = 0; index < count; index++) {
            var text = new StringBuilder(256);
            SendMessage(list, 0x0148, (IntPtr)index, text);
            if (!System.Text.RegularExpressions.Regex.IsMatch(text.ToString(), pattern)) continue;
            SendMessage(list, 0x014E, (IntPtr)index, IntPtr.Zero);
            return text.ToString();
        }
        return null;
    }

    // The visible words of a window tell its pages apart.
    public static string Words(IntPtr window) {
        var words = new StringBuilder(Text(window));
        EnumChildWindows(window, (child, state) => {
            if (IsWindowVisible(child)) words.Append('|').Append(Text(child));
            return true;
        }, IntPtr.Zero);
        return words.ToString();
    }
}
'@

$click = 0x00F5
$nextButton = 1

function Wait-Until([scriptblock]$Condition, [string]$What, [int]$Seconds = 90) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        $value = & $Condition
        if ($value) { return $value }
        Start-Sleep -Milliseconds 200
    }
    throw "Timed out waiting for $What."
}

function Save-Window([IntPtr]$Window, [string]$Path) {
    [void][Native]::SetForegroundWindow($Window)
    Start-Sleep -Milliseconds 700
    $outer = [Native+Rect]::new()
    [void][Native]::GetWindowRect($Window, [ref]$outer)
    # The window rectangle includes an invisible resize border and a thin frame.
    # Crop to what is inside them.
    $seen = [Native+Rect]::new()
    $size = [Runtime.InteropServices.Marshal]::SizeOf($seen)
    if ([Native]::DwmGetWindowAttribute($Window, 9, [ref]$seen, $size) -ne 0) { $seen = $outer }

    $bitmap = [Drawing.Bitmap]::new($outer.Right - $outer.Left, $outer.Bottom - $outer.Top)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    $context = $graphics.GetHdc()
    try { [void][Native]::PrintWindow($Window, $context, 2) }
    finally { $graphics.ReleaseHdc($context); $graphics.Dispose() }
    $frame = 2
    $crop = [Drawing.Rectangle]::new($seen.Left - $outer.Left + $frame, $seen.Top - $outer.Top + $frame,
        $seen.Right - $seen.Left - 2 * $frame, $seen.Bottom - $seen.Top - 2 * $frame)
    $picture = $bitmap.Clone($crop, $bitmap.PixelFormat)
    $picture.Save($Path, [Drawing.Imaging.ImageFormat]::Png)
    $picture.Dispose()
    $bitmap.Dispose()
}

function Get-Dialog { [Native]::Dialogs($process.Id) | Select-Object -First 1 }

# Waits for the page after $Before whose main button can be pressed.
function Wait-Page([string]$Before) {
    Wait-Until -What "the page after: $Before" {
        $window = Get-Dialog
        if (-not $window) { return }
        $words = [Native]::Words($window)
        $button = [Native]::GetDlgItem($window, $nextButton)
        if ($words -ne $Before -and [Native]::IsWindowEnabled($button)) { $window }
    }
}

# A second run would skip the language page and offer to repair the first install.
function Reset-Installation {
    $entries = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
        Where-Object { $_.GetValue('DisplayName') -eq 'Meowcal Sub' }
    foreach ($entry in $entries) {
        $uninstaller = $entry.GetValue('UninstallString').Trim('"')
        Start-Process $uninstaller '/S'
        [void](Wait-Until -What 'the uninstaller' { -not (Test-Path $entry.PSPath) })
    }
    Remove-Item 'HKCU:\Software\PeterShanxin\Meowcal Sub' -Recurse -Force -ErrorAction SilentlyContinue
}

function Save-Pages([string]$Language, [string]$Choice) {
    $folder = (New-Item -ItemType Directory -Force (Join-Path $Out $Language)).FullName
    $process = Start-Process $Setup -PassThru
    try {
        $window = Wait-Page ''
        $list = [Native]::GetDlgItem($window, 1002)
        if (-not [Native]::Choose($list, $Choice)) { throw "The installer does not offer $Choice." }
        Save-Window $window (Join-Path $folder 'installer-language.png')

        foreach ($page in 'welcome', 'folder', 'copied', 'finish') {
            $before = [Native]::Words($window)
            [void][Native]::PostMessage([Native]::GetDlgItem($window, $nextButton), $click, 0, 0)
            $window = Wait-Page $before
            if ($page -eq 'finish') {
                # The install page also has a button, disabled until the files are copied.
                Start-Sleep -Seconds 2
                $window = Get-Dialog
            }
            Save-Window $window (Join-Path $folder "installer-$page.png")
        }
    }
    finally {
        # Closing the last page here keeps the installer from starting the app.
        Get-Process | Where-Object { $_.Id -eq $process.Id } | Stop-Process -Force
    }
}

Save-Pages 'en' 'English'
Reset-Installation
Save-Pages 'zh' 'Chinese|中文'
Write-Host "Saved the installer pages to $Out."
