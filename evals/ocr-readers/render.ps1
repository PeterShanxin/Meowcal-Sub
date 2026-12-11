param([Parameter(Mandatory)][string]$OutputDirectory, [string]$HeldOutPath)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore, PresentationFramework, WindowsBase
$rows = Import-Csv "$PSScriptRoot/dialogue.tsv" -Delimiter "`t" -Encoding utf8
$byLanguage = if ($HeldOutPath) {
    Import-Csv $HeldOutPath -Delimiter "`t" -Encoding utf8 | Group-Object tag -AsHashTable -AsString
}
$fonts = @{
    ko = 'Malgun Gothic','Gulim','Batang'
    ja = 'Yu Gothic','MS Gothic'
    th = 'Leelawadee UI','Tahoma'
    hi = 'Nirmala UI','Mangal','Aparajita'
    ta = 'Nirmala UI','Latha','Vijaya','Nirmala Text'
    te = 'Nirmala UI','Gautami','Vani','Nirmala Text'
    ar = 'Tahoma','Arial'
    he = 'Arial','Tahoma'
    'zh-Hans' = 'Microsoft YaHei','SimSun'
    'zh-Hant' = 'Microsoft JhengHei','Microsoft YaHei','MingLiU'
}
$fonts.mr = $fonts.hi
$fonts.yue = $fonts.'zh-Hant'
foreach ($tag in 'fa','ur','ug') { $fonts[$tag] = 'Tahoma','Arial','Microsoft Uighur' }
$available = [Windows.Media.Fonts]::SystemFontFamilies.Source
$null = New-Item -ItemType Directory -Force $OutputDirectory

function Write-Caption($text, $tag, $family, $size, $file) {
    $flow = if ($tag -in 'ar','fa','ug','ur','he') { 'RightToLeft' } else { 'LeftToRight' }
    $shaped = [Windows.Media.FormattedText]::new($text, [cultureinfo]::GetCultureInfo($tag),
        $flow, [Windows.Media.Typeface]::new($family), $size, [Windows.Media.Brushes]::White, 1.0)
    $ink = $shaped.BuildGeometry([Windows.Point]::new(0,0))
    $box = $ink.Bounds
    if ($box.IsEmpty -or $box.Width -gt 950 -or $box.Height -gt 86) { throw "Caption outside strip: $file" }
    $visual = [Windows.Media.DrawingVisual]::new()
    $draw = $visual.RenderOpen()
    $draw.PushTransform([Windows.Media.TranslateTransform]::new(
        [math]::Round(480-$box.Width/2)-$box.X, 80-$box.Height-$box.Y))
    $pen = [Windows.Media.Pen]::new([Windows.Media.Brushes]::Black, 3)
    $pen.LineJoin = 'Round'
    $draw.DrawGeometry($null, $pen, $ink)
    $draw.DrawGeometry([Windows.Media.Brushes]::White,$null,$ink)
    $draw.Pop()
    $draw.Close()
    $bitmap = [Windows.Media.Imaging.RenderTargetBitmap]::new(960,96,96,96,[Windows.Media.PixelFormats]::Pbgra32)
    $bitmap.Render($visual)
    $png = [Windows.Media.Imaging.PngBitmapEncoder]::new()
    $png.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
    $out = [IO.File]::Create($file)
    try { $png.Save($out) } finally { $out.Dispose() }
}

$inventory = foreach ($row in $rows) {
    $tag = $row.tag
    $families = $fonts[$tag] ?? @('Segoe UI','Arial')
    $lines = if ($HeldOutPath) { $byLanguage[$tag].text -join '' } else { $row.h1+$row.h2+$row.h3+$row.h4 }
    $characters = ($row.practice+$lines).ToCharArray() |
        Where-Object { [char]::GetUnicodeCategory($_) -ne 'Format' } | Sort-Object -Unique
    $used = @(foreach ($family in $families) {
        if ($available -notcontains $family) { continue }
        $typeface = [Windows.Media.Typeface]::new($family)
        $glyph = $null
        if (!$typeface.TryGetGlyphTypeface([ref]$glyph)) { continue }
        if (@($characters | Where-Object { !$glyph.CharacterToGlyphMap.ContainsKey([int]$_) }).Count) { continue }
        $family
    })
    $used = @($used | Select-Object -First 2)
    if (!$used.Count) { throw "No Windows font covers $tag" }
    foreach ($i in 0..($used.Count-1)) {
        foreach ($size in 32,48) {
            Write-Caption $row.practice $tag $used[$i] $size "$OutputDirectory/$tag-practice-$i-$size.png"
        }
    }
    if ($HeldOutPath) {
        foreach ($cue in $byLanguage[$tag]) {
            $n = ([int]$cue.clip-1)*10 + [int]$cue.line - 1
            $font = $used[[int][math]::Floor($n / 2) % $used.Count]
            $size = @(32,48)[$n%2]
            Write-Caption $cue.text $tag $font $size "$OutputDirectory/$tag-$($cue.clip)-$($cue.line).png"
        }
    } else { foreach ($n in 1..4) {
        $font = $used[[int][math]::Floor(($n-1) / 2) % $used.Count]
        $size = @(32,48)[($n-1)%2]
        Write-Caption $row."h$n" $tag $font $size "$OutputDirectory/$tag-h$n.png"
    } }
    [ordered]@{tag=$tag; fonts=$used}
}
ConvertTo-Json -InputObject @($inventory) -Depth 4 | Set-Content "$OutputDirectory/fonts.json" -Encoding utf8NoBOM
