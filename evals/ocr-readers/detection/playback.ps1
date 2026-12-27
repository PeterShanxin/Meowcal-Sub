# Render offscreen at four samples per second and time only the Core process.
param([Parameter(Mandatory)][string]$Core, [Parameter(Mandatory)][string]$OutputFile)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore, PresentationFramework, WindowsBase
$utf8 = [Text.UTF8Encoding]::new($false)
$exe = (Resolve-Path -LiteralPath $Core).Path
$output = [IO.Path]::GetFullPath($OutputFile)
$storage = Join-Path (Split-Path $output) 'isolated-core'
$version = (Get-Content "$PSScriptRoot/../../../core/Cargo.toml" | Select-String '^version = "([^"]+)"').Matches[0].Groups[1].Value

function Invoke-ReadRequest($method, $parameters, [byte[]]$pixels = @()) {
    $request = @{api=1; id=1; method=$method; params=$parameters; payloadBytes=$pixels.Length}
    $header = $utf8.GetBytes((ConvertTo-Json $request -Compress) + "`n")
    $pipe = $reader.StandardInput.BaseStream
    $pipe.Write($header, 0, $header.Length)
    $pipe.Write($pixels, 0, $pixels.Length)
    $pipe.Flush()
    $reply = $reader.StandardOutput.ReadLine() | ConvertFrom-Json
    if (!$reply.result) { throw "Failed $method request: $($reply.error.message)" }
    $reply.result
}

function New-Scene($tick, $lines, $style, $opacity) {
    $visual = [Windows.Media.DrawingVisual]::new()
    $dc = $visual.RenderOpen()
    $sky = [Windows.Media.LinearGradientBrush]::new(
        [Windows.Media.Colors]::SteelBlue, [Windows.Media.Colors]::MidnightBlue, 90)
    $dc.DrawRectangle($sky, $null, [Windows.Rect]::new(0,0,$width,$height))
    # A passing skyline with independently scrolling foreground railings.
    for ($i = 0; $i -lt 24; $i++) {
        $x = (($i*83 + $tick*7) % 1992) - 110
        $y = (17 + ($i*47 % 79)) * $height / 160
        $dc.DrawRectangle([Windows.Media.Brushes]::DarkSlateGray, $null,
            [Windows.Rect]::new($x,$y,80,$height))
        for ($r = 0; $r -lt 4; $r++) {
            $dc.DrawRectangle([Windows.Media.Brushes]::CadetBlue, $null,
                [Windows.Rect]::new(($x+7),($y+9+$r*23),54,10))
        }
    }
    for ($x = ($tick*19 % 137); $x -lt $width; $x += 137) {
        $dc.DrawRectangle([Windows.Media.Brushes]::Black, $null,
            [Windows.Rect]::new($x,($height*0.65),8,$height))
    }
    for ($i = 0; $i -lt $lines.Count; $i++) {
        $text = [Windows.Media.FormattedText]::new($lines[$i], [cultureinfo]::GetCultureInfo($tag),
            'LeftToRight', [Windows.Media.Typeface]::new($font), $size, [Windows.Media.Brushes]::White, 1.0)
        $shape = $text.BuildGeometry([Windows.Point]::new(0,0))
        $box = $shape.Bounds
        $cx = if ($style -eq 'beside') { 0.28 + 0.44*$i } else { 0.5 }
        $cy = if ($style -eq 'beside') { 0.7 } else { 0.7 - 0.4*($lines.Count-1-$i) }
        $x = [math]::Round($width*$cx - $box.Width/2)
        $y = [math]::Round($height*$cy - $box.Height/2)
        if ($box.IsEmpty -or $x -lt 0 -or $x+$box.Width -gt $width) { throw 'Invalid text bounds' }
        # In a two-line fade the original bottom line stays fully visible.
        $dc.PushOpacity($(if ($i -eq 0) { $opacity } else { 1 }))
        $dc.PushTransform([Windows.Media.TranslateTransform]::new(($x-$box.X),($y-$box.Y)))
        if ($style -ne 'plain') {
            $pen = [Windows.Media.Pen]::new([Windows.Media.Brushes]::Black, 5)
            $pen.LineJoin = 'Round'
            $dc.DrawGeometry($null, $pen, $shape)
        }
        $dc.DrawGeometry([Windows.Media.Brushes]::White, $null, $shape)
        $dc.Pop()
        $dc.Pop()
    }
    $dc.Close()
    $bitmap = [Windows.Media.Imaging.RenderTargetBitmap]::new($width,$height,96,96,[Windows.Media.PixelFormats]::Pbgra32)
    $bitmap.Render($visual)
    $pixels = [byte[]]::new($width*$height*4)
    $bitmap.CopyPixels($pixels, ($width*4), 0)
    return ,$pixels
}

function Measure-Scene($group, $tick, $lines, $style = 'outline', $opacity = 1) {
    $motion = switch ($group) {
        'outside' { 3 + $tick % 2 }
        'changing' { $tick % 32 }
        default { $tick }
    }
    $pixels = New-Scene $motion $lines $style $opacity
    $digest = [Convert]::ToBase64String($hash.ComputeHash($pixels))
    $reader.Refresh()
    $start = $reader.TotalProcessorTime
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $result = Invoke-ReadRequest ocrRecognizeBgra $frame $pixels
    $clock.Stop()
    $reader.Refresh()
    $cpu = ($reader.TotalProcessorTime - $start).TotalMilliseconds
    $row = [ordered]@{group=$group; tag=$tag; tick=$tick; sha256=$digest; truth=$lines
        cpuMs=$cpu; wallMs=$clock.Elapsed.TotalMilliseconds; text=$result.text; boxes=$result.boxes
        scores=$result.lineConfidence}
    $log.WriteLine((ConvertTo-Json $row -Compress -Depth 6))
}

$reader = [Diagnostics.Process]::new()
$reader.StartInfo.FileName = $exe
$reader.StartInfo.UseShellExecute = $false
$reader.StartInfo.CreateNoWindow = $true
$reader.StartInfo.RedirectStandardInput = $true
$reader.StartInfo.RedirectStandardOutput = $true
$reader.StartInfo.StandardOutputEncoding = $utf8
$reader.StartInfo.EnvironmentVariables['TOKIO_WORKER_THREADS'] = '2'
$hash = [Security.Cryptography.SHA256]::Create()
$log = [IO.StreamWriter]::new($output, $false, $utf8)
try {
    $started = $reader.Start()
    if (!$started) { throw 'Cannot start Core' }
    Write-Host "Core PID $($reader.Id) SHA256 $((Get-FileHash $exe).Hash)"
    $hello = Invoke-ReadRequest hello @{client='sub1'; profile='development'; expectedVersion=$version
        forceCpu=$true; storageRoot=$storage}
    foreach ($row in Get-Content "$PSScriptRoot/lines.tsv" -Encoding utf8) {
        $tag, $font, $w, $h, $s, $a, $b, $c, $d, $short, $long, $fade, $name, $other = $row.Split("`t")
        $width, $height, $size = [int]$w, [int]$h, [int]$s
        $null = Invoke-ReadRequest ocrInitialize @{engine='ppOcrV6'; maxThreads=4}
        $frame = @{engine='ppOcrV6'; maxThreads=4; width=$width; height=$height; stride=($width*4); timeoutMs=30000}
        if ($hello.capabilities -contains 'ocrSubtitleArea') { $frame.subtitleArea = 1 }
        Measure-Scene warmup 0 @($a)
        for ($t = 0; $t -lt 80; $t++) {
            if ($t -lt 3) { Measure-Scene ordinary $t @() }
            elseif ($t -lt 12) { Measure-Scene ordinary $t @($a) }
            elseif ($t -lt 21) { Measure-Scene ordinary $t @($b) }
            elseif ($t -lt 28) { Measure-Scene ordinary $t @($c,$b) }
            elseif ($t -lt 34) { Measure-Scene ordinary $t @($c) beside }
            elseif ($t -lt 41) { Measure-Scene ordinary $t @($c,$d) beside }
            elseif ($t -lt 46) { Measure-Scene ordinary $t @($short) plain }
            elseif ($t -lt 54) { Measure-Scene ordinary $t @($long) plain }
            elseif ($t -lt 65) { Measure-Scene ordinary $t @($fade) outline ([math]::Min(1.0, (1.0+[math]::Min(($t-54),(64-$t)))/4)) }
            elseif ($t -lt 68) { Measure-Scene ordinary $t @() }
            elseif ($t -lt 74) { Measure-Scene ordinary $t @($name,$other) plain }
            else { Measure-Scene ordinary $t @($other,$name) plain }
        }
        $changes = @($a,$b,$c,$d,$short,$long,$fade,$name)
        for ($t = 0; $t -lt 128; $t++) {
            Measure-Scene changing $t @($changes[$t % $changes.Length])
        }
        # Score these probes separately so they cannot improve the CPU average.
        $probe = 0
        foreach ($opacity in 0.25,0.4,0.5,0.65,0.8,1.0) {
            foreach ($style in 'outline','plain') {
                $null = Invoke-ReadRequest ocrInitialize @{engine='ppOcrV6'; maxThreads=4}
                Measure-Scene outside $probe @($a) $style
                $probe++
                Measure-Scene outside $probe @($d,$a) $style $opacity
                $probe++
            }
        }
        $log.Flush()
        Write-Host "Finished $tag"
    }
} finally {
    $log.Dispose()
    $hash.Dispose()
    if ($started) {
        $reader.StandardInput.Close()
        $reader.WaitForExit()
        Write-Host "Core exited with $($reader.ExitCode)"
    }
    $reader.Dispose()
}
