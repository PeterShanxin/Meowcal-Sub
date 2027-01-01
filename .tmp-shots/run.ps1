param([string]$What = "all", [switch]$Old, [switch]$Tests)
$ErrorActionPreference = "Continue"
$T = "C:\Repos\Meowcal-Sub-526\.local\usage-shots-tmp"
cd $T\new
cmd /c "git fetch -q origin claude/project-thread-shw4fo 2>&1 & git checkout -q -f --detach FETCH_HEAD 2>&1"
git log -1 --format=%h
if ($Old) {
  foreach ($r in "v0.19.0", "origin/main") {
    $n = if ($r -eq "origin/main") { "main" } else { $r }
    cmd /c "git worktree add -q --detach $T\$n $r 2>&1"
    copy .tmp-shots\j.mjs $T\$n\scripts\user-flows\j.mjs
    cd $T\$n; node scripts/user-flows/j.mjs $n 2>&1 | % { "$_" }; cd $T\new
  }
}
copy .tmp-shots\j.mjs scripts\user-flows\j.mjs
if ($What -ne "none") { node scripts/user-flows/j.mjs new $What 2>&1 | % { "$_" } }
if ($Tests) {
  'import c from "./playwright.config.mjs"; export default { ...c, webServer: [c.webServer[1]] };' | Set-Content -Encoding ascii pw-local.config.mjs
  $env:MEOWCAL_BROWSER_CHANNEL = "msedge"
  node ..\..\..\node_modules\@playwright\test\cli.js test -c pw-local.config.mjs browser.usage- browser.smoke browser.ui-audit --reporter=line 2>&1 | Select-String 'Error:|Expected|Received|unexpected value|failed|passed|^    \[Google' | % { "$_" }
}
"EXIT"
