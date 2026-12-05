param(
    [string]$RunId = "local-e2e-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$runRoot = Join-Path $projectRoot ".run"
$statePath = Join-Path $runRoot "local-e2e-benchmark-stack.json"
$safeRunId = $RunId -replace '[^a-zA-Z0-9_-]', '_'
$evidenceDir = Join-Path $projectRoot "evidence\local-e2e\$safeRunId"
$logDir = Join-Path $evidenceDir "service-logs"
$runtimeNodeLogDir = Join-Path $runRoot "logs\local-e2e-$safeRunId-nodes"
$deploymentBackupDir = Join-Path $evidenceDir "preexisting-deployments-backup"
$preexistingDeploymentNames = @()
$relayPorts = @(8545,8546,8547,8553,8554,8566,8567,8568,8569,8570)
$sourcePort = 8548
$destinationPort = 8549
$managedPorts = @($relayPorts) + @($sourcePort, $destinationPort)
$hardhatRuntimeRoot = Join-Path $runRoot "hardhat-$safeRunId"
$hardhatAppData = Join-Path $hardhatRuntimeRoot "Roaming"
$hardhatLocalAppData = Join-Path $hardhatRuntimeRoot "Local"

if (Test-Path $statePath) {
    throw "A tracked local E2E benchmark stack already exists. Run script\stop-local-e2e-benchmark.ps1 first."
}
if (Test-Path $evidenceDir) {
    throw "Evidence directory already exists; choose a new -RunId: $evidenceDir"
}
foreach ($port in $managedPorts) {
    $listener = netstat -ano | Select-String -Pattern ":$port\s+.*LISTENING\s+(\d+)\s*$" | Select-Object -First 1
    if ($listener) {
        $listenerPid = [regex]::Match($listener.Line, 'LISTENING\s+(\d+)\s*$').Groups[1].Value
        throw "Required port $port is already in use by PID $listenerPid."
    }
}

New-Item -ItemType Directory -Force -Path $runRoot, $logDir, $runtimeNodeLogDir, $hardhatAppData, $hardhatLocalAppData | Out-Null
# Hardhat's Windows global-directory initialization is not concurrency-safe.
# Pre-create it once in a run-scoped location before spawning twelve nodes.
New-Item -ItemType Directory -Force -Path (Join-Path $hardhatAppData "hardhat-nodejs\Config") | Out-Null
$startedAtUtc = (Get-Date).ToUniversalTime().ToString("o")
$baselineNodePids = @(Get-Process node -ErrorAction SilentlyContinue | ForEach-Object Id)
$processes = @()

function Save-State {
    $state = [PSCustomObject]@{
        schemaVersion = 1
        runId = $safeRunId
        mode = "CONTROLLED_LOCAL_E2E_BENCHMARK"
        startedAtUtc = $startedAtUtc
        evidenceDir = $evidenceDir
        logDir = $logDir
        runtimeNodeLogDir = $runtimeNodeLogDir
        deploymentBackupDir = $deploymentBackupDir
        preexistingDeploymentNames = $preexistingDeploymentNames
        baselineNodePids = $baselineNodePids
        managedPorts = $managedPorts
        sourceRpc = "http://127.0.0.1:$sourcePort"
        destinationRpc = "http://127.0.0.1:$destinationPort"
        processes = $script:processes
        localRegistryAddress = $env:LOCAL_REGISTRY_ADDRESS
        sourceAppAddress = $env:SOURCE_APP_ADDRESS
        destinationReceiverAddress = $env:DC_TARGET_RECEIVER_ADDRESS
        provenance = "CONTROLLED_LOCAL_HARDHAT_PIPELINE_WITH_REAL_GROTH16_PROOFS"
    }
    $state | ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 $statePath
}

function Start-TrackedProcess {
    param([string]$Name, [string]$Command)
    $nodeIdsBefore = @(Get-Process node -ErrorAction SilentlyContinue | ForEach-Object Id)
    $processLogDir = if ($Name -match '^(relay_\d+|source_chain|destination_chain)$') { $runtimeNodeLogDir } else { $logDir }
    $stdout = Join-Path $processLogDir "$Name.out.log"
    $stderr = Join-Path $processLogDir "$Name.err.log"
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "cmd.exe"
    $scopedCommand = "set `"APPDATA=$hardhatAppData`"&& set `"LOCALAPPDATA=$hardhatLocalAppData`"&& $Command"
    $psi.Arguments = "/d /c $scopedCommand 1>>`"$stdout`" 2>>`"$stderr`""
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
    throw "Local RPC on port $Port did not become ready."
}

function Invoke-LoggedNpx {
    param([string]$Name, [string[]]$Arguments)
    $logPath = Join-Path $logDir "$Name.log"
    $previousAppData = $env:APPDATA
    $previousLocalAppData = $env:LOCALAPPDATA
    try {
        $env:APPDATA = $hardhatAppData
        $env:LOCALAPPDATA = $hardhatLocalAppData
        & npx.cmd @Arguments 2>&1 | Tee-Object -FilePath $logPath
        if ($LASTEXITCODE -ne 0) { throw "$Name failed with exit code $LASTEXITCODE. See $logPath" }
    } finally {
        $env:APPDATA = $previousAppData
        $env:LOCALAPPDATA = $previousLocalAppData
    }
}

Save-State
$env:EXPERIMENT_OUTPUT_DIR = $evidenceDir
$env:EXPERIMENT_RUN_ID = $safeRunId
$env:EXPERIMENT_SEED = $safeRunId
$env:LOCAL_E2E_MODE = "1"
$env:CHARON_SOURCE_RPC_URL = "http://127.0.0.1:$sourcePort"
$env:CHARON_DESTINATION_RPC_URL = "http://127.0.0.1:$destinationPort"
$env:SC2RC_POLL_INTERVAL_MS = "250"
$env:SC2RC_BATCH_TIMEOUT_MS = "1000"
$env:SC2RC_MAX_BLOCK_RANGE = "1000"
$env:RC2DC_BATCH_TIMEOUT_MS = "1000"
$env:ENABLE_EXPERIMENT_ONCHAIN = "0"
$env:RESUME_BRAIN = "0"

try {
    $deploymentNames = @("sourceChain", "destinationChain") + (1..10 | ForEach-Object { "relayChain$_" })
    $preexistingDeploymentNames = @($deploymentNames | Where-Object {
        Test-Path (Join-Path $projectRoot "deployments\$_")
    })
    Save-State
    foreach ($name in $preexistingDeploymentNames) {
        $source = Join-Path $projectRoot "deployments\$name"
        New-Item -ItemType Directory -Force -Path $deploymentBackupDir | Out-Null
        Copy-Item -LiteralPath $source -Destination $deploymentBackupDir -Recurse
    }

    for ($index = 0; $index -lt $relayPorts.Count; $index++) {
        Start-TrackedProcess -Name "relay_$($index + 1)" -Command "npx hardhat node --port $($relayPorts[$index])"
    }
    Start-TrackedProcess -Name "source_chain" -Command "npx hardhat node --port $sourcePort"
    Start-TrackedProcess -Name "destination_chain" -Command "npx hardhat node --port $destinationPort"
    foreach ($port in $managedPorts) { Wait-Rpc -Port $port }
    Write-Host "All 12 local RPC endpoints are ready."

    for ($index = 1; $index -le 10; $index++) {
        Invoke-LoggedNpx -Name "deploy_relay_$index" -Arguments @("hardhat", "run", "script/deploy.js", "--network", "relayChain$index")
    }
    Invoke-LoggedNpx -Name "deploy_source" -Arguments @("hardhat", "run", "script/deploy-source.js", "--network", "sourceChain")
    Invoke-LoggedNpx -Name "deploy_destination" -Arguments @("hardhat", "run", "script/deploy-dc.js", "--network", "destinationChain")

    $env:LOCAL_REGISTRY_ADDRESS = (Get-Content -Raw (Join-Path $projectRoot "deployments\relayChain1\NewRelayRegistry.json") | ConvertFrom-Json).address
    $env:OPTIMISTIC_REGISTRY_ADDRESS = (Get-Content -Raw (Join-Path $projectRoot "deployments\relayChain1\OptimisticModelRegistry.json") | ConvertFrom-Json).address
    $env:SOURCE_APP_ADDRESS = (Get-Content -Raw (Join-Path $projectRoot "deployments\sourceChain\SourceApp.json") | ConvertFrom-Json).address
    $env:DC_TARGET_RECEIVER_ADDRESS = (Get-Content -Raw (Join-Path $projectRoot "deployments\destinationChain\TargetReceiver.json") | ConvertFrom-Json).address
    $env:TARGET_RECEIVER_ADDRESS = $env:DC_TARGET_RECEIVER_ADDRESS
    Save-State

    Invoke-LoggedNpx -Name "register_relays" -Arguments @("hardhat", "run", "script/registerRelays.js", "--network", "relayChain1")
    Invoke-LoggedNpx -Name "register_watchtower" -Arguments @("hardhat", "run", "script/registerWatchtower.js", "--network", "relayChain1")
    Invoke-LoggedNpx -Name "initialize_relay_metrics" -Arguments @("hardhat", "run", "script/initialize-local-relay-metrics.js", "--network", "relayChain1")

    $deploymentSnapshot = Join-Path $evidenceDir "deployments-snapshot"
    New-Item -ItemType Directory -Force -Path $deploymentSnapshot | Out-Null
    foreach ($name in $deploymentNames) {
        Copy-Item -LiteralPath (Join-Path $projectRoot "deployments\$name") -Destination $deploymentSnapshot -Recurse
    }

    Start-TrackedProcess -Name "prover_rc2dc" -Command "node script\prover-rc2dc.js"
    Start-Sleep -Seconds 2
    Start-TrackedProcess -Name "prover_sc2rc" -Command "node script\prover-sc2rc.js --seed $safeRunId"
    Start-Sleep -Seconds 5

    $stackManifest = Get-Content -Raw $statePath | ConvertFrom-Json
    $stackManifest | ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 (Join-Path $evidenceDir "stack_start_manifest.json")
    Write-Host ""
    Write-Host "Controlled local E2E benchmark stack is ready."
    Write-Host "Run ID:   $safeRunId"
    Write-Host "Evidence: $evidenceDir"
    Write-Host "Next: node script/run_local_e2e_benchmark.js (preflight only)"
} catch {
    Write-Error $_
    Write-Host "Startup stopped. Run script\stop-local-e2e-benchmark.ps1 to clean up only tracked processes."
    exit 1
}
