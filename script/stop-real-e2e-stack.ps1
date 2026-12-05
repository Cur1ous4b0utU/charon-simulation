$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$statePath = Join-Path $projectRoot ".run\real-e2e-stack.json"

if (-not (Test-Path $statePath)) {
    Write-Host "No tracked Real E2E stack found."
    exit 0
}

$state = Get-Content -Raw $statePath | ConvertFrom-Json
$entries = @($state.processes)
[array]::Reverse($entries)
foreach ($entry in $entries) {
    foreach ($childPid in @($entry.childPids)) {
        Stop-Process -Id ([int]$childPid) -Force -ErrorAction SilentlyContinue
    }
    Stop-Process -Id ([int]$entry.pid) -Force -ErrorAction SilentlyContinue
    Write-Host "Stopped $($entry.name)"
}

# npx can detach its Node child before PID discovery. Clean up only listeners on
# ports owned by this stack, and never touch a Node process that predated it.
$baselineNodePids = @($state.baselineNodePids | ForEach-Object { [int]$_ })
$startedAt = [datetime]$state.startedAtUtc
foreach ($port in @($state.managedPorts)) {
    $listener = netstat -ano | Select-String -Pattern ":$port\s+.*LISTENING\s+(\d+)\s*$" | Select-Object -First 1
    if (-not $listener) { continue }
    $listenerPid = [int][regex]::Match($listener.Line, 'LISTENING\s+(\d+)\s*$').Groups[1].Value
    if ($listenerPid -in $baselineNodePids) { continue }
    $process = Get-Process -Id $listenerPid -ErrorAction SilentlyContinue
    if ($process -and $process.StartTime.ToUniversalTime() -ge $startedAt.ToUniversalTime()) {
        Stop-Process -Id $listenerPid -Force -ErrorAction SilentlyContinue
        Write-Host "Stopped residual listener on port $port (PID $listenerPid)"
    }
}

$finalStatePath = Join-Path $state.evidenceDir "stack_stop_manifest.json"
$finalState = [PSCustomObject]@{
    schemaVersion = 1
    runId = $state.runId
    startedAtUtc = $state.startedAtUtc
    stoppedAtUtc = (Get-Date).ToUniversalTime().ToString("o")
    processes = $state.processes
}
$finalState | ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 $finalStatePath
Remove-Item -LiteralPath $statePath
Write-Host "Tracked Real E2E stack stopped."
Write-Host "Evidence retained at: $($state.evidenceDir)"
