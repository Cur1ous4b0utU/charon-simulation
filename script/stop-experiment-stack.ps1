$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$statePath = Join-Path $projectRoot ".run\experiment-stack.json"
if (-not (Test-Path $statePath)) {
    Write-Host "No tracked experiment stack found."
    exit 0
}

$tracked = Get-Content -Raw $statePath | ConvertFrom-Json
$entries = if ($tracked.processes) { @($tracked.processes) } else { @($tracked) }
function Stop-TrackedTree([int]$ProcessId) {
    Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
}
foreach ($entry in $entries) {
    foreach ($childPid in @($entry.childPids)) {
        Stop-Process -Id $childPid -Force -ErrorAction SilentlyContinue
    }
    $p = Get-Process -Id $entry.pid -ErrorAction SilentlyContinue
    if ($p) {
        Stop-TrackedTree -ProcessId $entry.pid
        Write-Host "Stopped $($entry.name) (PID $($entry.pid))"
    }
}

# npx/cmd can detach a Node child before its PID is observed. Remove only Node
# processes created after this stack started; preserve anything already running.
if ($null -ne $tracked.baselineNodePids) {
    $baselineNodePids = @($tracked.baselineNodePids | ForEach-Object { [int]$_ })
    $residualNodes = @(Get-Process node -ErrorAction SilentlyContinue |
        Where-Object { $_.Id -notin $baselineNodePids })
    foreach ($nodeProcess in $residualNodes) {
        Stop-Process -Id $nodeProcess.Id -Force -ErrorAction SilentlyContinue
        Write-Host "Stopped residual stack node (PID $($nodeProcess.Id))"
    }
}
Remove-Item -LiteralPath $statePath
