param([Parameter(Mandatory)][string]$Scratch)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore, PresentationFramework, WindowsBase
$frames = New-Item -ItemType Directory -Force (Join-Path $Scratch frames)
$fonts = @{ ko='Malgun Gothic'; zh='Microsoft YaHei'; th='Leelawadee UI'
    hi='Nirmala UI'; mr='Nirmala UI'; ta='Nirmala UI'; te='Nirmala UI'
    ar='Tahoma'; fa='Tahoma'; ur='Tahoma' }
$rows = foreach ($row in Get-Content "$PSScriptRoot/sentences.tsv" -Encoding utf8) {
    if (!$row) { continue }
    $tag, $sentences = $row.Split("`t")
    $font = if ($fonts.ContainsKey($tag)) { $fonts[$tag] } else { 'Segoe UI' }
    $direction = if ($tag -in 'ar','fa','ur') { 'RightToLeft' } else { 'LeftToRight' }
    $index = 0
    foreach ($sentence in $sentences) {
        foreach ($size in 32,48) {
            $text = [Windows.Media.FormattedText]::new($sentence, [cultureinfo]::GetCultureInfo($tag),
                $direction, [Windows.Media.Typeface]::new($font), $size, [Windows.Media.Brushes]::White, 1.0)
            $geometry = $text.BuildGeometry([Windows.Point]::new(0,0))
            $bounds = $geometry.Bounds
            if ($bounds.Width -gt 1260 -or $bounds.IsEmpty) { throw "Invalid line bounds for $sentence" }
            $x = [math]::Round(640 - $bounds.Width / 2)
            $y = [math]::Round(650 - $bounds.Height)
            $visual = [Windows.Media.DrawingVisual]::new()
            $dc = $visual.RenderOpen()
            $dc.DrawRectangle([Windows.Media.Brushes]::Gray, $null, [Windows.Rect]::new(0,0,1280,720))
            $dc.PushTransform([Windows.Media.TranslateTransform]::new($x-$bounds.X, $y-$bounds.Y))
            $pen = [Windows.Media.Pen]::new([Windows.Media.Brushes]::Black, 4)
            $pen.LineJoin = 'Round'
            $dc.DrawGeometry($null, $pen, $geometry)
            $dc.DrawGeometry([Windows.Media.Brushes]::White, $null, $geometry)
            $dc.Pop()
            $dc.Close()
            $bitmap = [Windows.Media.Imaging.RenderTargetBitmap]::new(1280,720,96,96,[Windows.Media.PixelFormats]::Pbgra32)
            $bitmap.Render($visual)
            $pixels = [byte[]]::new(1280*720*4)
            $bitmap.CopyPixels($pixels,5120,0)
            $id = "$tag-$index-$size"
            [IO.File]::WriteAllBytes((Join-Path $frames "$id.bgra"),$pixels)
            [ordered]@{ id=$id; lang=$tag; truth=$sentence; font=$font; size=$size
                ink=@($x,$y,($x+$bounds.Width),($y+$bounds.Height)) }
        }
        $index++
    }
}
ConvertTo-Json -InputObject @($rows) -Depth 4 | Set-Content (Join-Path $Scratch frames.json) -Encoding utf8NoBOM
