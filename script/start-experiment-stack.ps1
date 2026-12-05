param(
    [switch]$Nodes,
    [switch]$Aggregator,
    [int]$Workers = 0,
    [string]$Seed = "Charon2026",
    [double]$RecoveryStabilizationAlpha = 0,
    [ValidateSet("fedavg", "median", "trimmed_mean", "geometric_median")]
    [string]$Aggregation = "median"
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$runDir = Join-Path $projectRoot ".run"
$safeSeed = $Seed -replace '[^a-zA-Z0-9_-]', '_'
$runStamp = Get-Date -Format "yyyyMMdd-HHmmss"
$logDir = Join-Path $runDir "logs\seed-$safeSeed-$runStamp"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$processes = @()
$baselineNodePids = @(Get-Process node -ErrorAction SilentlyContinue | ForEach-Object Id)

$requiredPorts = @()
if ($Nodes) { $requiredPorts += @(8545,8546,8547,8553,8554,8566,8567,8568,8569,8570) }
if ($Aggregator) { $requiredPorts += 3000 }
foreach ($port in $requiredPorts) {
    $listenerLine = netstat -ano | Select-String -Pattern ":$port\s+.*LISTENING\s+(\d+)\s*$" | Select-Object -First 1
    if ($listenerLine) {
        $listenerPid = [regex]::Match($listenerLine.Line, 'LISTENING\s+(\d+)\s*$').Groups[1].Value
        throw "Required port $port is already in use by PID $listenerPid. Stop the stale stack before starting seed $Seed."
    }
}

function Start-TrackedProcess {
    param([string]$Name, [string]$Command)
    $nodeIdsBefore = @(Get-Process node -ErrorAction SilentlyContinue | ForEach-Object Id)
    $stdout = Join-Path $logDir "$Name.out.log"
    $stderr = Join-Path $logDir "$Name.err.log"
    # PowerShell 5 Start-Process can fail when the inherited Windows environment
    # contains Path/PATH duplicates. Use shell execution so Windows inherits the
    # environment directly, while cmd performs per-service log redirection.
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "cmd.exe"
    $psi.Arguments = "/d /c $Command 1>>`"$stdout`" 2>>`"$stderr`""
    $psi.WorkingDirectory = $projectRoot
    $psi.UseShellExecute = $true
    $psi.CreateNoWindow = $true
    $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
    $p = [System.Diagnostics.Process]::Start($psi)
    $childPids = @()
    for ($attempt = 0; $attempt -lt 20 -and $childPids.Count -eq 0; $attempt++) {
        Start-Sleep -Milliseconds 100
        $childPids = @(Get-Process node -ErrorAction SilentlyContinue |
            Where-Object { $_.Id -notin $nodeIdsBefore } |
            ForEach-Object Id)
    }
    $script:processes += [PSCustomObject]@{ name = $Name; pid = $p.Id; childPids = $childPids; command = $Command }
    Write-Host "Started $Name (PID $($p.Id))"
}

if ($Nodes) {
    $ports = @(8545,8546,8547,8553,8554,8566,8567,8568,8569,8570)
    for ($i = 0; $i -lt $ports.Count; $i++) {
        Start-TrackedProcess -Name "relay_$($i + 1)" -Command "npx hardhat node --port $($ports[$i])"
    }
}

if ($Aggregator) {
    $env:AGGREGATION_STRATEGY = $Aggregation
    $env:EXPECTED_WORKERS = [Math]::Max($Workers + 1, 3)
    Start-TrackedProcess -Name "aggregator" -Command "set ENABLE_EXPERIMENT_ONCHAIN=0&& set AGGREGATION_STRATEGY=$Aggregation&& set EXPECTED_WORKERS=$($env:EXPECTED_WORKERS)&& set EXPERIMENT_SEED=$Seed&& node script\aggregator_server.js"
}

if ($Workers -gt 0) {
    if (-not $Aggregator) { throw "Workers require -Aggregator" }
    for ($i = 1; $i -le $Workers; $i++) {
        Start-TrackedProcess -Name "worker_$i" -Command "set EXPERIMENT_SEED=$Seed&& set RESUME_BRAIN=0&& set RECOVERY_STABILIZATION_ALPHA=$RecoveryStabilizationAlpha&& node script\watchtower_worker.js $i"
    }
}

$statePath = Join-Path $runDir "experiment-stack.json"
$state = [PSCustomObject]@{
    seed = $Seed
    logDir = $logDir
    baselineNodePids = $baselineNodePids
    processes = $processes
}
$state | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 $statePath
Write-Host "Stack state: $statePath"
Write-Host "Run logs: $logDir"
Write-Host "Use script\stop-experiment-stack.ps1 to stop only these tracked processes."
