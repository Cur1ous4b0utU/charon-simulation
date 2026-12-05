param(
    [Parameter(Mandatory = $true)]
    [string]$RunId
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$safeRunId = $RunId -replace '[^a-zA-Z0-9_-]', '_'
$evidenceDir = Join-Path $projectRoot "evidence\real-e2e\$safeRunId"
$archiveDir = Join-Path $projectRoot "archive"
$activeState = Join-Path $projectRoot ".run\real-e2e-stack.json"

if (Test-Path $activeState) { throw "Stop the tracked Real E2E stack before freezing evidence." }
if (-not (Test-Path $evidenceDir -PathType Container)) { throw "Missing evidence directory: $evidenceDir" }

$runManifestPath = Join-Path $evidenceDir "real_e2e_run_manifest.json"
$stopManifestPath = Join-Path $evidenceDir "stack_stop_manifest.json"
if (-not (Test-Path $runManifestPath) -or -not (Test-Path $stopManifestPath)) {
    throw "Evidence must contain both completed run and stop manifests."
}
$runManifest = Get-Content -Raw $runManifestPath | ConvertFrom-Json
if ($runManifest.status -ne "COMPLETE" -or $runManifest.validation.status -ne "VALIDATED_ALL_RECEIPTS") {
    throw "Evidence is not COMPLETE and VALIDATED_ALL_RECEIPTS."
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$bundleName = "real-e2e-$safeRunId-$stamp"
$stagingDir = Join-Path $archiveDir $bundleName
$zipPath = Join-Path $archiveDir "$bundleName.zip"
$externalManifestPath = Join-Path $archiveDir "$bundleName.manifest.json"
if ((Test-Path $stagingDir) -or (Test-Path $zipPath) -or (Test-Path $externalManifestPath)) {
    throw "Archive target already exists: $bundleName"
}
New-Item -ItemType Directory -Force -Path $stagingDir | Out-Null

$excluded = @()
$included = @()
$evidenceFiles = Get-ChildItem $evidenceDir -Recurse -File
foreach ($file in $evidenceFiles) {
    $relative = $file.FullName.Substring($evidenceDir.Length).TrimStart('\')
    if ($relative -like "service-logs\relay_*.out.log" -or $relative -like "service-logs\relay_*.err.log") {
        $excluded += [PSCustomObject]@{
            path = $relative.Replace("\", "/")
            reason = "Raw Hardhat node logs expose deterministic development private keys; excluded from shareable evidence ZIP."
        }
        continue
    }
    $included += [PSCustomObject]@{ source = $file.FullName; target = "evidence\$relative" }
}

$sourceFiles = @(
    "script\collect_real_e2e_evidence.js",
    "script\lib\e2e-evidence.js",
    "script\start-real-e2e-stack.ps1",
    "script\stop-real-e2e-stack.ps1",
    "script\initialize-local-relay-metrics.js",
    "script\prover-sc2rc.js",
    "script\prover-rc2dc.js",
    "script\cost-logger.js",
    "script\deploy.js",
    "script\deployAllBaseSepolia.js",
    "script\deploy-dc.js",
    "contracts\SourceApp.sol",
    "contracts\RelayRegistry.sol",
    "contracts\TargetReceiver.sol",
    "contracts\Verifier.sol",
    "circuits\proof.circom",
    "package.json",
    "package-lock.json",
    "REPRODUCE.md",
    "IMPLEMENTATION_REVISION_REPORT.md"
)
foreach ($relative in $sourceFiles) {
    $source = Join-Path $projectRoot $relative
    if (-not (Test-Path $source -PathType Leaf)) { throw "Missing evidence source file: $relative" }
    $included += [PSCustomObject]@{ source = $source; target = "source-snapshot\$relative" }
}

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

# Fail closed if a shareable text artifact contains a common secret assignment
# or a Hardhat private-key banner.
$secretPattern = '(?i)(MY_PRIVATE_KEY|WATCHTOWER_PRIVATE_KEY|RELAYER_KEY_ON_RC\d+|RECLAIM_SECRET)\s*=|Private Key\s*:'
$secretHits = @()
foreach ($entry in $included) {
    if ([IO.Path]::GetExtension($entry.source) -notin @('.json','.csv','.log','.txt','.md','.js','.ps1','.sol','.circom')) { continue }
    $match = Select-String -LiteralPath $entry.source -Pattern $secretPattern -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($match) { $secretHits += $entry.target }
}
if ($secretHits.Count -gt 0) {
    throw "Potential secret material found in shareable files: $($secretHits -join ', ')"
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
    provenance = "OBSERVED_HYBRID_TESTNET_LOCAL_PIPELINE"
    warning = "Base Sepolia -> local Hardhat relay -> Ethereum Sepolia with synthetic Watchtower telemetry; not physical latency or a fully public relay-chain claim."
    runStatus = $runManifest.status
    validationStatus = $runManifest.validation.status
    git = [PSCustomObject]@{ commit = "$gitCommit"; dirty = ($gitStatus.Count -gt 0) }
    files = $hashEntries
    excludedFiles = $excluded
}

$excluded | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 (Join-Path $stagingDir "EXCLUDED_FILES.json")
$bundleManifest | ConvertTo-Json -Depth 10 | Set-Content -Encoding UTF8 (Join-Path $stagingDir "EVIDENCE_BUNDLE_MANIFEST.json")
$bundleManifest | ConvertTo-Json -Depth 10 | Set-Content -Encoding UTF8 $externalManifestPath

Compress-Archive -LiteralPath $stagingDir -DestinationPath $zipPath -CompressionLevel Optimal
$zipHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $zipPath).Hash.ToLowerInvariant()
Write-Host "Evidence ZIP:    $zipPath"
Write-Host "Manifest:        $externalManifestPath"
Write-Host "Included files:  $($hashEntries.Count)"
Write-Host "Excluded files:  $($excluded.Count)"
Write-Host "ZIP SHA-256:     $zipHash"
Write-Host "Staging copy retained at: $stagingDir"
