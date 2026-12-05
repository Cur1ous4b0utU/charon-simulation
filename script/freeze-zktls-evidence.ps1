param(
    [Parameter(Mandatory = $true)]
    [string]$RunId
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$safeRunId = $RunId -replace '[^a-zA-Z0-9_-]', '_'
$evidenceDir = Join-Path $projectRoot "evidence\zktls\$safeRunId"
$archiveDir = Join-Path $projectRoot "archive"

if (-not (Test-Path -LiteralPath $evidenceDir -PathType Container)) {
    throw "Missing ZK-TLS evidence directory: $evidenceDir"
}
$checkpointPath = Join-Path $evidenceDir "checkpoint.json"
$configPath = Join-Path $evidenceDir "config.json"
$summaryPath = Join-Path $evidenceDir "summary.json"
$trialsPath = Join-Path $evidenceDir "trials.json"
foreach ($required in @($checkpointPath, $configPath, $summaryPath, $trialsPath)) {
    if (-not (Test-Path -LiteralPath $required -PathType Leaf)) { throw "Missing required file: $required" }
}

$checkpoint = Get-Content -Raw -LiteralPath $checkpointPath | ConvertFrom-Json
$config = Get-Content -Raw -LiteralPath $configPath | ConvertFrom-Json
$summary = Get-Content -Raw -LiteralPath $summaryPath | ConvertFrom-Json
$trials = Get-Content -Raw -LiteralPath $trialsPath | ConvertFrom-Json
$measured = @($trials | Where-Object phase -eq "measured")
$warmup = @($trials | Where-Object phase -eq "warmup")
if ($checkpoint.status -ne "complete") { throw "Checkpoint is not complete." }
if (@($trials | Where-Object { -not $_.onchainStaticVerification }).Count -ne 0) {
    throw "At least one proof did not pass the official Reclaim verifier static call."
}
$transactionTrials = @($trials | Where-Object { $_.transactionHash })
if ($transactionTrials.Count -eq 0) {
    $bundleMode = "CANONICAL_NO_PAID_TRANSACTIONS"
    $expectedWarmup = [int]$config.workload.warmup
    $expectedMeasured = [int]$config.workload.measured
    $expectedTotal = $expectedWarmup + $expectedMeasured
    if ($checkpoint.completedTrials -ne $expectedTotal -or $summary.measuredProofs -ne $expectedMeasured) {
        throw "Canonical checkpoint/summary does not match the configured workload."
    }
    if ($measured.Count -ne $expectedMeasured -or $warmup.Count -ne $expectedWarmup) { throw "Unexpected canonical trial phase counts." }
    $bundleWarning = "Standalone Reclaim component benchmark. Generation includes network and attestor latency; on-chain values are estimates, not receipts or direct STWO verification."
} elseif ($transactionTrials.Count -eq $trials.Count) {
    $bundleMode = "BASE_SEPOLIA_RECEIPTS"
    if ($checkpoint.completedTrials -ne 3 -or $summary.measuredProofs -ne 3) {
        throw "Expected three measured proofs for Base Sepolia receipt mode."
    }
    if ($measured.Count -ne 3 -or $warmup.Count -ne 0) { throw "Unexpected testnet trial phase counts." }
    foreach ($trial in $trials) {
        if (-not $trial.gasUsed -or -not $trial.effectiveGasPrice -or -not $trial.blockNumber) {
            throw "Testnet transaction evidence is missing receipt fields."
        }
    }
    $bundleWarning = "Standalone Reclaim Base Sepolia receipt evidence. On-chain verification checks signed witness claims, not the underlying STWO transcript and not a combined VDF + ZK-TLS SNARK."
} else {
    throw "Mixed transaction/non-transaction trials are not a valid frozen design."
}
$proofFiles = @(Get-ChildItem -LiteralPath (Join-Path $evidenceDir "proofs") -File -Filter "*.json")
if ($proofFiles.Count -ne $trials.Count) { throw "Retained proof count does not match completed trials." }

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$bundleName = "zktls-$safeRunId-$stamp"
$stagingDir = Join-Path $archiveDir $bundleName
$zipPath = Join-Path $archiveDir "$bundleName.zip"
$externalManifest = Join-Path $archiveDir "$bundleName.manifest.json"
if ((Test-Path $stagingDir) -or (Test-Path $zipPath) -or (Test-Path $externalManifest)) {
    throw "Archive target already exists: $bundleName"
}
New-Item -ItemType Directory -Force -Path $stagingDir | Out-Null

$included = @()
foreach ($file in Get-ChildItem -LiteralPath $evidenceDir -Recurse -File) {
    $relative = $file.FullName.Substring($evidenceDir.Length).TrimStart('\')
    $included += [PSCustomObject]@{ source = $file.FullName; target = "evidence\$relative" }
}
$sourceFiles = @(
    "zktls-benchmark\package.json",
    "zktls-benchmark\package-lock.json",
    "zktls-benchmark\run_reclaim_zktls_benchmark.js",
    "zktls-benchmark\lib\benchmark.js",
    "script\run-zktls-benchmark.ps1",
    "script\freeze-zktls-evidence.ps1",
    "test\zktlsBenchmark.unit.test.js",
    "ZKTLS_ENGINEERING_REPORT.md",
    "IMPLEMENTATION_REVISION_REPORT.md",
    "REPRODUCE.md",
    "package.json"
)
foreach ($relative in $sourceFiles) {
    $source = Join-Path $projectRoot $relative
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "Missing source file: $relative" }
    $included += [PSCustomObject]@{ source = $source; target = "source-snapshot\$relative" }
}

$secretValues = @()
$envPath = Join-Path $projectRoot ".env"
if (Test-Path -LiteralPath $envPath) {
    $envLines = Get-Content -LiteralPath $envPath
    foreach ($key in @("RECLAIM_ID", "RECLAIM_SECRET", "MY_PRIVATE_KEY", "BASE_SEPOLIA_RPC_URL")) {
        $line = $envLines | Where-Object { $_ -match "^$key=" } | Select-Object -First 1
        if ($line) {
            $value = ($line -split '=', 2)[1].Trim().Trim('"').Trim("'")
            if ($value.Length -ge 8) { $secretValues += $value }
        }
    }
}
foreach ($entry in $included) {
    if ([IO.Path]::GetExtension($entry.source) -notin @('.json','.csv','.md','.js','.ps1')) { continue }
    $content = Get-Content -Raw -LiteralPath $entry.source
    foreach ($secret in $secretValues) {
        if ($content.Contains($secret)) { throw "A configured secret was found in shareable file $($entry.target)" }
    }
}

$hashEntries = @()
foreach ($entry in $included) {
    $destination = Join-Path $stagingDir $entry.target
    $parent = Split-Path -Parent $destination
    if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
    Copy-Item -LiteralPath $entry.source -Destination $destination
    $item = Get-Item -LiteralPath $entry.source
    $hashEntries += [PSCustomObject]@{
        path = $entry.target.Replace('\', '/')
        bytes = $item.Length
        sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $entry.source).Hash.ToLowerInvariant()
    }
}

$previousErrorAction = $ErrorActionPreference
$ErrorActionPreference = "Continue"
$gitCommit = (& git -C $projectRoot rev-parse HEAD 2>$null)
$gitStatus = @(& git -C $projectRoot status --porcelain --untracked-files=normal 2>$null)
$ErrorActionPreference = $previousErrorAction

$manifest = [PSCustomObject]@{
    schemaVersion = 1
    bundle = $bundleName
    runId = $safeRunId
    createdAtUtc = (Get-Date).ToUniversalTime().ToString("o")
    provenance = "THIRD_PARTY_RECLAIM_ZKFETCH_NON_TEE_STWO"
    mode = $bundleMode
    warning = $bundleWarning
    design = [PSCustomObject]@{ warmupProofs = $warmup.Count; measuredProofs = $measured.Count; paidTransactions = $transactionTrials.Count }
    publicationSummary = $summary
    git = [PSCustomObject]@{ commit = "$gitCommit"; dirty = ($gitStatus.Count -gt 0) }
    files = $hashEntries
}
$manifest | ConvertTo-Json -Depth 12 | Set-Content -Encoding UTF8 (Join-Path $stagingDir "ZKTLS_BUNDLE_MANIFEST.json")
$manifest | ConvertTo-Json -Depth 12 | Set-Content -Encoding UTF8 $externalManifest
Compress-Archive -LiteralPath $stagingDir -DestinationPath $zipPath -CompressionLevel Optimal
$zipHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $zipPath).Hash.ToLowerInvariant()

Write-Host "ZK-TLS ZIP:      $zipPath"
Write-Host "Manifest:        $externalManifest"
Write-Host "Included files:  $($hashEntries.Count)"
Write-Host "ZIP SHA-256:     $zipHash"
Write-Host "Staging retained at: $stagingDir"
