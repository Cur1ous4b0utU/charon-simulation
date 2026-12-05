param(
    [Parameter(Mandatory = $true)]
    [string]$RunId
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$safeRunId = $RunId -replace '[^a-zA-Z0-9_-]', '_'
$evidenceDir = Join-Path $projectRoot "evidence\local-e2e\$safeRunId"
$archiveDir = Join-Path $projectRoot "archive"
$activeState = Join-Path $projectRoot ".run\local-e2e-benchmark-stack.json"

if (Test-Path $activeState) { throw "Stop the tracked local E2E stack before freezing evidence." }
if (-not (Test-Path $evidenceDir -PathType Container)) { throw "Missing evidence directory: $evidenceDir" }

$runManifestPath = Join-Path $evidenceDir "local_e2e_benchmark_manifest.json"
$checkpointPath = Join-Path $evidenceDir "local_e2e_benchmark_checkpoint.json"
$stopManifestPath = Join-Path $evidenceDir "stack_stop_manifest.json"
$summaryPath = Join-Path $evidenceDir "local_e2e_publication_summary.json"
foreach ($required in @($runManifestPath, $checkpointPath, $stopManifestPath, $summaryPath)) {
    if (-not (Test-Path $required -PathType Leaf)) { throw "Missing required completed evidence file: $required" }
}

$runManifest = Get-Content -Raw $runManifestPath | ConvertFrom-Json
$checkpoint = Get-Content -Raw $checkpointPath | ConvertFrom-Json
$summary = Get-Content -Raw $summaryPath | ConvertFrom-Json
if ($checkpoint.status -ne "COMPLETE") { throw "Checkpoint is not COMPLETE." }
if ($runManifest.completedMeasurementTransactions -ne $runManifest.requestedMeasurementTransactions) {
    throw "Benchmark manifest is incomplete."
}
if ($runManifest.completedMeasurementTransactions -ne 1000 -or $runManifest.configuration.trials -ne 10) {
    throw "Expected canonical design of 10 trials and 1000 completed measured transactions."
}

$transactions = @(Import-Csv (Join-Path $evidenceDir "local_e2e_transactions.csv"))
$measurement = @($transactions | Where-Object { $_.phase -eq "measurement" })
$trialRows = @(Import-Csv (Join-Path $evidenceDir "local_e2e_trials.csv"))
$batchRows = @(Import-Csv (Join-Path $evidenceDir "local_e2e_batches.csv"))
if ($transactions.Count -ne 1100 -or $measurement.Count -ne 1000) { throw "Unexpected transaction row counts." }
if (@($measurement | Where-Object { $_.complete -ne "1" }).Count -ne 0) { throw "Incomplete measurement rows found." }
if ($trialRows.Count -ne 10 -or @($trialRows | Where-Object { $_.completed_transactions -ne "100" }).Count -ne 0) {
    throw "Trial-level completion validation failed."
}
if (@($transactions | Group-Object correlation_key | Where-Object Count -gt 1).Count -ne 0) {
    throw "Duplicate correlation keys found."
}
if (@($batchRows | Group-Object destination_tx_hash | Where-Object Count -gt 1).Count -ne 0) {
    throw "Duplicate destination transaction hashes found."
}

$nonEmptyErrors = @(Get-ChildItem (Join-Path $evidenceDir "service-logs") -Filter "*.err.log" | Where-Object Length -gt 0)
if ($nonEmptyErrors.Count -gt 0) { throw "Non-empty service stderr logs found: $($nonEmptyErrors.Name -join ', ')" }

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$bundleName = "local-e2e-$safeRunId-$stamp"
$stagingDir = Join-Path $archiveDir $bundleName
$zipPath = Join-Path $archiveDir "$bundleName.zip"
$externalManifestPath = Join-Path $archiveDir "$bundleName.manifest.json"
if ((Test-Path $stagingDir) -or (Test-Path $zipPath) -or (Test-Path $externalManifestPath)) {
    throw "Archive target already exists: $bundleName"
}
New-Item -ItemType Directory -Force -Path $stagingDir | Out-Null

$included = @()
foreach ($file in Get-ChildItem $evidenceDir -Recurse -File) {
    $relative = $file.FullName.Substring($evidenceDir.Length).TrimStart('\')
    if ($relative -match '^service-logs\\(relay_\d+|source_chain|destination_chain)\.(out|err)\.log$') {
        throw "Raw Hardhat node log must not be present in shareable evidence: $relative"
    }
    $included += [PSCustomObject]@{ source = $file.FullName; target = "evidence\$relative" }
}

$sourceFiles = @(
    "script\run_local_e2e_benchmark.js",
    "script\summarize_local_e2e.js",
    "script\start-local-e2e-benchmark.ps1",
    "script\stop-local-e2e-benchmark.ps1",
    "script\freeze-local-e2e-evidence.ps1",
    "script\lib\e2e-evidence.js",
    "script\lib\pipeline-stage-log.js",
    "script\prover-sc2rc.js",
    "script\prover-rc2dc.js",
    "script\cost-logger.js",
    "script\deploy.js",
    "script\deploy-source.js",
    "script\deploy-dc.js",
    "script\registerRelays.js",
    "script\registerWatchtower.js",
    "script\initialize-local-relay-metrics.js",
    "contracts\SourceApp.sol",
    "contracts\RelayRegistry.sol",
    "contracts\TargetReceiver.sol",
    "contracts\Verifier.sol",
    "circuits\proof.circom",
    "build\zkp\proof.r1cs",
    "build\zkp\proof_final.zkey",
    "build\zkp\proof_vkey.json",
    "build\zkp\proof_js\proof.wasm",
    "hardhat.config.js",
    "package.json",
    "package-lock.json",
    "REPRODUCE.md",
    "IMPLEMENTATION_REVISION_REPORT.md"
    "artifact-manifest.json"
)
foreach ($relative in $sourceFiles) {
    $source = Join-Path $projectRoot $relative
    if (-not (Test-Path $source -PathType Leaf)) { throw "Missing evidence source file: $relative" }
    $included += [PSCustomObject]@{ source = $source; target = "source-snapshot\$relative" }
}

$secretPattern = '(?i)(MY_PRIVATE_KEY|WATCHTOWER_PRIVATE_KEY|RELAYER_KEY_ON_RC\d+|RECLAIM_SECRET)\s*=|Private Key\s*:'
$secretHits = @()
foreach ($entry in $included) {
    if ([IO.Path]::GetExtension($entry.source) -notin @('.json','.csv','.log','.txt','.md','.js','.ps1','.sol','.circom')) { continue }
    $match = Select-String -LiteralPath $entry.source -Pattern $secretPattern -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($match) { $secretHits += $entry.target }
}
if ($secretHits.Count -gt 0) { throw "Potential secret material found: $($secretHits -join ', ')" }

$hashEntries = @()
foreach ($entry in $included) {
    $destination = Join-Path $stagingDir $entry.target
    $parent = Split-Path -Parent $destination
    if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
    Copy-Item -LiteralPath $entry.source -Destination $destination
    $item = Get-Item -LiteralPath $entry.source
    $hashEntries += [PSCustomObject]@{
        path = $entry.target.Replace("\", "/")
        bytes = $item.Length
        sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $entry.source).Hash.ToLowerInvariant()
    }
}

$previousErrorAction = $ErrorActionPreference
$ErrorActionPreference = "Continue"
$gitCommit = (& git -C $projectRoot rev-parse HEAD 2>$null)
$gitStatus = @(& git -C $projectRoot status --porcelain --untracked-files=normal 2>$null)
$ErrorActionPreference = $previousErrorAction

$bundleManifest = [PSCustomObject]@{
    schemaVersion = 1
    bundle = $bundleName
    runId = $safeRunId
    createdAtUtc = (Get-Date).ToUniversalTime().ToString("o")
    provenance = "CONTROLLED_LOCAL_HARDHAT_PIPELINE_WITH_REAL_GROTH16_PROOFS"
    warning = "Controlled twelve-process local Hardhat pipeline with fixed synthetic relay metrics; not public-chain consensus/finality or physical cross-chain latency."
    status = $checkpoint.status
    design = [PSCustomObject]@{
        trials = 10
        warmupTransactionsPerTrial = 10
        measuredTransactionsPerTrial = 100
        completedMeasuredTransactions = 1000
        independentUnit = "trial"
    }
    publicationSummary = $summary
    git = [PSCustomObject]@{ commit = "$gitCommit"; dirty = ($gitStatus.Count -gt 0) }
    files = $hashEntries
}

$bundleManifest | ConvertTo-Json -Depth 12 | Set-Content -Encoding UTF8 (Join-Path $stagingDir "LOCAL_E2E_BUNDLE_MANIFEST.json")
$bundleManifest | ConvertTo-Json -Depth 12 | Set-Content -Encoding UTF8 $externalManifestPath
Compress-Archive -LiteralPath $stagingDir -DestinationPath $zipPath -CompressionLevel Optimal
$zipHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $zipPath).Hash.ToLowerInvariant()

Write-Host "Local E2E ZIP:   $zipPath"
Write-Host "Manifest:       $externalManifestPath"
Write-Host "Included files: $($hashEntries.Count)"
Write-Host "ZIP SHA-256:    $zipHash"
Write-Host "Staging retained at: $stagingDir"
