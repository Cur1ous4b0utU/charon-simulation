$ErrorActionPreference = "Continue"
$projectRoot = Split-Path -Parent $PSScriptRoot
$statePath = Join-Path $projectRoot ".run\local-e2e-benchmark-stack.json"

if (-not (Test-Path $statePath)) {
    Write-Host "No tracked local E2E benchmark stack was found."
    exit 0
}

$state = Get-Content -Raw $statePath | ConvertFrom-Json
$entries = @($state.processes)
[array]::Reverse($entries)
foreach ($entry in $entries) {
    foreach ($pidValue in @($entry.childPids) + @($entry.pid)) {
        if ($pidValue) {
            Stop-Process -Id ([int]$pidValue) -Force -ErrorAction SilentlyContinue
        }
    }
    Write-Host "Stopped $($entry.name)"
}

Start-Sleep -Milliseconds 500
$baselineNodePids = @($state.baselineNodePids | ForEach-Object { [int]$_ })
$startedAt = [datetime]$state.startedAtUtc
foreach ($port in @($state.managedPorts)) {
    $listener = netstat -ano | Select-String -Pattern ":$port\s+.*LISTENING\s+(\d+)\s*$" | Select-Object -First 1
    if ($listener) {
        $listenerPid = [int][regex]::Match($listener.Line, 'LISTENING\s+(\d+)\s*$').Groups[1].Value
        $process = Get-Process -Id $listenerPid -ErrorAction SilentlyContinue
        if ($listenerPid -notin $baselineNodePids -and $process -and $process.StartTime.ToUniversalTime() -ge $startedAt.ToUniversalTime()) {
            Stop-Process -Id $listenerPid -Force -ErrorAction SilentlyContinue
            Write-Host "Stopped residual managed listener on port $port (PID $listenerPid)"
        }
    }
}

# Restore the deployment folders that existed before the temporary local run.
$deploymentRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot "deployments"))
$allDeploymentNames = @("sourceChain", "destinationChain") + (1..10 | ForEach-Object { "relayChain$_" })
$preexistingNames = @($state.preexistingDeploymentNames)
foreach ($name in $allDeploymentNames) {
    $current = [IO.Path]::GetFullPath((Join-Path $deploymentRoot $name))
    if (-not $current.StartsWith($deploymentRoot, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing to restore deployment path outside workspace: $current"
    }
    if (Test-Path $current) { Remove-Item -LiteralPath $current -Recurse -Force }
    $backup = Join-Path $state.deploymentBackupDir $name
    if ($name -in $preexistingNames -and (Test-Path $backup)) {
        Copy-Item -LiteralPath $backup -Destination $deploymentRoot -Recurse
        Write-Host "Restored pre-run deployment folder $name"
    }
}

$stoppedManifest = [PSCustomObject]@{
    schemaVersion = 1
    runId = $state.runId
    stoppedAtUtc = (Get-Date).ToUniversalTime().ToString("o")
    processes = $state.processes
}
$stoppedManifest | ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 (Join-Path $state.evidenceDir "stack_stop_manifest.json")
Remove-Item -LiteralPath $statePath -Force
Write-Host "Tracked local E2E benchmark stack stopped."
Write-Host "Evidence retained at: $($state.evidenceDir)"
