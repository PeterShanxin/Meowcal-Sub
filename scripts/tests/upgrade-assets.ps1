# Only this step gets the read-only token. Never pass credentials to a test process.
param([switch]$CandidateOnly)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
. "$PSScriptRoot/upgrade-contract.ps1"
Assert-UpgradeHost
$arch = $env:UPGRADE_ARCH
$store = $env:UPGRADE_CHANNEL -eq 'store'
$sha = $env:UPGRADE_SHA
$root = Join-Path $env:RUNNER_TEMP 'upgrade493'
$null = New-Item -ItemType Directory -Path $root
$api = 'https://api.github.com/repos/PeterShanxin/Meowcal-Sub/actions'
$runUrl = "$api/runs/$env:UPGRADE_RUN"
$headers = @{ Authorization="Bearer $env:GH_TOKEN" }
$run = Invoke-RestMethod $runUrl -Headers $headers
Assert-Preflight $run $env:UPGRADE_RUN $sha
git merge-base --is-ancestor $sha $env:GITHUB_SHA
if ($LASTEXITCODE) { throw 'Preflight commit must be on main.' }
$app = git show "$($sha):package.json" | ConvertFrom-Json
$core = git show "$($sha):config/meowcal-core.lock.json" | ConvertFrom-Json
if ($app.version -ne '0.16.0' -or $core.coreVersion -ne '0.3.3') { throw 'Unexpected candidate.' }

if ($store) {
    $artifactName = "meowcal-sub-store-$arch"
    $baseline = "MeowcalSub-1.0.11.0-$arch-Release.msix"
    $digest = @{
        arm64='0c542c7b32038d2a842fb0263677a0a48a4414f18df269859f31fa94fa5424d8'
        x64='9ddc86ca000b1d437cd14280d6a8b08114c61cf39614cbc68bd88c366ba23068'
    }
    $pattern = "^MeowcalSub-(\d+\.\d+\.\d+\.0)-$arch-Release\.msix$"
    $ext = 'msix'
} else {
    $artifactName = "meowcal-sub-$arch-packages"
    $baseline = "Meowcal.Sub_0.15.0_$arch-setup.exe"
    $digest = @{
        arm64='bfce6e42ce42e3e7e36ceea1c358ae44525f58b5e676186184b041b0bdb8adf7'
        x64='5a286e2c24c9312b5aae288097eac310d29b8cb9b5d1f2233ab2d48791d85169'
    }
    # Tauri produces a space locally. GitHub normalizes it to a dot on release.
    $pattern = "^Meowcal[. ]Sub_0\.16\.0_$arch-setup\.exe$"
    $ext = 'exe'
}
$artifacts = (Invoke-RestMethod "$runUrl/artifacts?per_page=100" -Headers $headers).artifacts
$matchesByName = @($artifacts | Where-Object name -eq $artifactName)
if ($matchesByName.Count -ne 1) { throw 'Expected one preflight artifact.' }
$artifact = $matchesByName[0]
Assert-UpgradeArtifact $artifact $run
$archive = Join-Path $root 'preflight.zip'
try {
    Invoke-WebRequest "$api/artifacts/$($artifact.id)/zip" -Headers $headers -OutFile $archive
} catch { throw 'Could not fetch the candidate archive.' }
Assert-UpgradeDigest $archive $artifact.digest
$zip = [IO.Compression.ZipFile]::OpenRead($archive)
try {
    $entries = @($zip.Entries | Where-Object Name -match $pattern)
    if ($entries.Count -ne 1) { throw 'Expected one matching candidate package.' }
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entries[0], "$root/new.$ext")
} finally { $zip.Dispose() }

if (-not $CandidateOnly) {
    Invoke-WebRequest "https://github.com/PeterShanxin/Meowcal-Sub/releases/download/v0.15.0/$baseline" -OutFile "$root/old.$ext"
    Assert-UpgradeDigest "$root/old.$ext" "sha256:$($digest[$arch])"
} else {
    git diff --quiet $sha HEAD -- core/config/engine-manifest.v1.json
    if ($LASTEXITCODE) { throw 'The download manifest differs from the preflight revision.' }
}
$source = @{
    architecture=$arch; channel=$env:UPGRADE_CHANNEL; revision=$sha; preflight=$run.id
    artifact=$artifact.id; digest=$artifact.digest
    candidateHash=(Get-FileHash "$root/new.$ext").Hash
}
if (-not $CandidateOnly) { $source.baselineHash = $digest[$arch] }
$source | ConvertTo-Json | Set-Content "$root/source.json"
