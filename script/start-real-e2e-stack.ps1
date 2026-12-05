param(
    [string]$RunId = "real-e2e-$(Get-Date -Format 'yyyyMMdd-HHmmss')",
    [switch]$IncludeFRL,
    [ValidateRange(3, 29)]
    [int]$Workers = 3
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$runRoot = Join-Path $projectRoot ".run"
$statePath = Join-Path $runRoot "real-e2e-stack.json"
$safeRunId = $RunId -replace '[^a-zA-Z0-9_-]', '_'
$evidenceDir = Join-Path $projectRoot "evidence\real-e2e\$safeRunId"
$logDir = Join-Path $evidenceDir "service-logs"
$ports = @(8545,8546,8547,8553,8554,8566,8567,8568,8569,8570)

if (Test-Path $statePath) {
    throw "A tracked Real E2E stack already exists. Run script\stop-real-e2e-stack.ps1 first."
}
if (Test-Path $evidenceDir) {
    throw "Evidence directory already exists; choose a new -RunId: $evidenceDir"
}

$requiredPorts = @($ports)
if ($IncludeFRL) { $requiredPorts += 3000 }
foreach ($port in $requiredPorts) {
    $listener = netstat -ano | Select-String -Pattern ":$port\s+.*LISTENING\s+(\d+)\s*$" | Select-Object -First 1
    if ($listener) {
        $listenerPid = [regex]::Match($listener.Line, 'LISTENING\s+(\d+)\s*$').Groups[1].Value
        throw "Required port $port is already in use by PID $listenerPid."
    }
}

New-Item -ItemType Directory -Force -Path $runRoot, $logDir | Out-Null
$startedAtUtc = (Get-Date).ToUniversalTime().ToString("o")
$baselineNodePids = @(Get-Process node -ErrorAction SilentlyContinue | ForEach-Object Id)
$processes = @()

function Save-State {
    $state = [PSCustomObject]@{
        schemaVersion = 1
        runId = $safeRunId
        startedAtUtc = $startedAtUtc
        evidenceDir = $evidenceDir
        logDir = $logDir
        baselineNodePids = $baselineNodePids
        managedPorts = $requiredPorts
        processes = $script:processes
        localRegistryAddress = $env:LOCAL_REGISTRY_ADDRESS
        optimisticRegistryAddress = $env:OPTIMISTIC_REGISTRY_ADDRESS
        sourceAppAddress = $env:SOURCE_APP_ADDRESS
        destinationReceiverAddress = $env:DC_TARGET_RECEIVER_ADDRESS
        telemetryProvenance = "SYNTHETIC telemetry feeding an observed hybrid public-testnet/local pipeline"
        frlEnabled = [bool]$IncludeFRL
        workers = if ($IncludeFRL) { $Workers } else { 0 }
    }
    $state | ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 $statePath
}

function Start-TrackedProcess {
    param([string]$Name, [string]$Command)
    $nodeIdsBefore = @(Get-Process node -ErrorAction SilentlyContinue | ForEach-Object Id)
    $stdout = Join-Path $logDir "$Name.out.log"
    $stderr = Join-Path $logDir "$Name.err.log"
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "cmd.exe"
    $psi.Arguments = "/d /c $Command 1>>`"$stdout`" 2>>`"$stderr`""
    $psi.WorkingDirectory = $projectRoot
    $psi.UseShellExecute = $true
    $psi.CreateNoWindow = $true
    $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
    $process = [System.Diagnostics.Process]::Start($psi)
    $childPids = @()
    for ($attempt = 0; $attempt -lt 30 -and $childPids.Count -eq 0; $attempt++) {
        Start-Sleep -Milliseconds 100
        $childPids = @(Get-Process node -ErrorAction SilentlyContinue |
            Where-Object { $_.Id -notin $nodeIdsBefore } |
            ForEach-Object Id)
    }
    $script:processes += [PSCustomObject]@{
        name = $Name
        pid = $process.Id
        childPids = $childPids
        command = $Command
        stdout = $stdout
        stderr = $stderr
    }
    Save-State
    Write-Host "Started $Name (PID $($process.Id))"
}

function Wait-Rpc([int]$Port) {
    $body = '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}'
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        try {
            $response = Invoke-RestMethod -Uri "http://127.0.0.1:$Port" -Method Post -ContentType "application/json" -Body $body -TimeoutSec 2
            if ($response.result) { return }
        } catch {}
        Start-Sleep -Seconds 1
    }
    throw "Local relay RPC on port $Port did not become ready."
}

function Invoke-LoggedNpx {
    param([string]$Name, [string[]]$Arguments)
    $logPath = Join-Path $logDir "$Name.log"
    & npx.cmd @Arguments 2>&1 | Tee-Object -FilePath $logPath
    if ($LASTEXITCODE -ne 0) { throw "$Name failed with exit code $LASTEXITCODE. See $logPath" }
}

Save-State
$env:EXPERIMENT_OUTPUT_DIR = $evidenceDir
$env:EXPERIMENT_SEED = $safeRunId
$env:TELEMETRY_MODE = "simulation"
$env:RESUME_BRAIN = "0"
$env:ENABLE_EXPERIMENT_ONCHAIN = "0"

try {
    for ($index = 0; $index -lt $ports.Count; $index++) {
        Start-TrackedProcess -Name "relay_$($index + 1)" -Command "npx hardhat node --port $($ports[$index])"
    }
    foreach ($port in $ports) { Wait-Rpc -Port $port }
    Write-Host "All 10 local relay RPC endpoints are ready."

    for ($index = 1; $index -le 10; $index++) {
        Invoke-LoggedNpx -Name "deploy_relay_$index" -Arguments @("hardhat", "run", "script/deploy.js", "--network", "relayChain$index")
    }

    $localRegistryFile = Join-Path $projectRoot "deployments\relayChain1\NewRelayRegistry.json"
    $optimisticRegistryFile = Join-Path $projectRoot "deployments\relayChain1\OptimisticModelRegistry.json"
    $env:LOCAL_REGISTRY_ADDRESS = (Get-Content -Raw $localRegistryFile | ConvertFrom-Json).address
    $env:OPTIMISTIC_REGISTRY_ADDRESS = (Get-Content -Raw $optimisticRegistryFile | ConvertFrom-Json).address
    $sourceAppFile = Join-Path $projectRoot "deployments\baseSepolia\SourceApp.json"
    $destinationReceiverFile = Join-Path $projectRoot "deployments\ethereumSepolia\TargetReceiver.json"
    if (-not (Test-Path $sourceAppFile)) { throw "Missing Base Sepolia SourceApp deployment: $sourceAppFile" }
    if (-not (Test-Path $destinationReceiverFile)) { throw "Missing Ethereum Sepolia TargetReceiver deployment: $destinationReceiverFile" }
    $env:SOURCE_APP_ADDRESS = (Get-Content -Raw $sourceAppFile | ConvertFrom-Json).address
    $env:DC_TARGET_RECEIVER_ADDRESS = (Get-Content -Raw $destinationReceiverFile | ConvertFrom-Json).address
    $env:TARGET_RECEIVER_ADDRESS = $env:DC_TARGET_RECEIVER_ADDRESS
    Save-State

    Invoke-LoggedNpx -Name "register_relays" -Arguments @("hardhat", "run", "script/registerRelays.js", "--network", "relayChain1")
    Invoke-LoggedNpx -Name "register_watchtower" -Arguments @("hardhat", "run", "script/registerWatchtower.js", "--network", "relayChain1")
    Invoke-LoggedNpx -Name "initialize_relay_metrics" -Arguments @("hardhat", "run", "script/initialize-local-relay-metrics.js", "--network", "relayChain1")

    $deploymentSnapshot = Join-Path $evidenceDir "deployments-snapshot"
    New-Item -ItemType Directory -Force -Path $deploymentSnapshot | Out-Null
    Copy-Item -Path (Join-Path $projectRoot "deployments\baseSepolia") -Destination $deploymentSnapshot -Recurse
    Copy-Item -Path (Join-Path $projectRoot "deployments\ethereumSepolia") -Destination $deploymentSnapshot -Recurse
    for ($index = 1; $index -le 10; $index++) {
        Copy-Item -Path (Join-Path $projectRoot "deployments\relayChain$index") -Destination $deploymentSnapshot -Recurse
    }

    Start-TrackedProcess -Name "echo_api" -Command "node script\echo_api.js"
    Start-TrackedProcess -Name "watchtower" -Command "node script\watchtower.js --seed $safeRunId"

    if ($IncludeFRL) {
        $env:EXPECTED_WORKERS = $Workers
        Start-TrackedProcess -Name "aggregator" -Command "node script\aggregator_server.js"
        for ($index = 1; $index -le $Workers; $index++) {
            Start-TrackedProcess -Name "worker_$index" -Command "node script\watchtower_worker.js $index"
        }
    }

    Start-Sleep -Seconds 5
    Start-TrackedProcess -Name "prover_sc2rc" -Command "node script\prover-sc2rc.js --seed $safeRunId"
    Start-TrackedProcess -Name "prover_rc2dc" -Command "node script\prover-rc2dc.js"
    Start-Sleep -Seconds 8

    $stackManifest = Get-Content -Raw $statePath | ConvertFrom-Json
    $stackManifest | ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 (Join-Path $evidenceDir "stack_start_manifest.json")
    Write-Host ""
    Write-Host "Real E2E stack is ready."
    Write-Host "Run ID:   $safeRunId"
    Write-Host "Evidence: $evidenceDir"
    Write-Host "Logs:     $logDir"
    Write-Host "Next: node script/collect_real_e2e_evidence.js (preflight only)"
} catch {
    Write-Error $_
    Write-Host "Startup stopped. Run script\stop-real-e2e-stack.ps1 to clean up only tracked processes."
    exit 1
}
