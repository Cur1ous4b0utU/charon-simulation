param(
    [Parameter(Mandatory = $true)]
    [string]$RunId
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$safeRunId = $RunId -replace '[^a-zA-Z0-9_-]', '_'
$evidenceDir = Join-Path $projectRoot "evidence\scenario3\$safeRunId"
$archiveDir = Join-Path $projectRoot "archive"

if (-not (Test-Path -LiteralPath $evidenceDir -PathType Container)) {
    throw "Missing Scenario 3 testnet evidence directory: $evidenceDir"
}
$checkpoint = Get-Content -Raw -LiteralPath (Join-Path $evidenceDir "testnet_gas_checkpoint.json") | ConvertFrom-Json
$runManifest = Get-Content -Raw -LiteralPath (Join-Path $evidenceDir "testnet_gas_manifest.json") | ConvertFrom-Json
$deployments = Get-Content -Raw -LiteralPath (Join-Path $evidenceDir "deployment_receipts.json") | ConvertFrom-Json
$receipts = Get-Content -Raw -LiteralPath (Join-Path $evidenceDir "testnet_gas_receipts.json") | ConvertFrom-Json

if ($checkpoint.status -ne "COMPLETE" -or $checkpoint.completedTransactions -ne 6 -or $checkpoint.expectedTransactions -ne 6) {
    throw "Checkpoint is not COMPLETE 6/6."
}
if ($runManifest.status -ne "COMPLETE" -or $runManifest.provenance -ne "OBSERVED_PUBLIC_TESTNET_RECEIPT_GAS_VALID_INPUTS") {
    throw "Run manifest provenance/status validation failed."
}
if ($deployments.Count -lt 1 -or $deployments.Count -gt 2 -or $receipts.Count -ne 6) { throw "Expected one or two current-artifact deployments and six verification receipts." }
if (@($deployments | Where-Object status -ne 1).Count -ne 0 -or @($receipts | Where-Object status -ne 1).Count -ne 0) {
    throw "At least one transaction receipt is not successful."
}
if (@($receipts | Where-Object { -not $_.validInputConfirmedByStaticCall }).Count -ne 0) {
    throw "At least one call lacks valid-input static-call confirmation."
}
$grothDeployment = $deployments | Where-Object component -eq "batch_groth16_verifier_deployment"
$vdfDeployment = $deployments | Where-Object component -eq "wesolowski_vdf_v2_verifier_deployment"
if ($grothDeployment -and $grothDeployment.runtimeBytecodeHash -ne $runManifest.preflight.contracts.batchGroth16Verifier.expectedRuntimeBytecodeHash) {
    throw "Groth16 deployment does not match the current artifact hash."
}
if (-not $grothDeployment -and -not $runManifest.preflight.contracts.batchGroth16Verifier.artifactMatchesDeployment) {
    throw "Reused Groth16 deployment does not match the current artifact hash."
}
if (-not $vdfDeployment -or $vdfDeployment.runtimeBytecodeHash -ne $runManifest.preflight.contracts.wesolowskiVdfVerifierV2.expectedRuntimeBytecodeHash) {
    throw "Wesolowski VDF v2 deployment does not match the current artifact hash."
}
if (@($receipts | Where-Object component -eq "batch_groth16_valid_proof").Count -ne 3 -or
    @($receipts | Where-Object component -eq "wesolowski_vdf_v2_valid_proof").Count -ne 3) {
    throw "Unexpected component receipt counts."
}
$allTransactions = @($deployments) + @($receipts)
if (@($allTransactions | Group-Object transactionHash | Where-Object Count -ne 1).Count -ne 0) {
    throw "Duplicate transaction hashes found."
}
$totalFeeWei = [bigint]0
foreach ($record in $allTransactions) { $totalFeeWei += [bigint]$record.totalFeeWei }
$balanceDeltaWei = [bigint]$runManifest.signerBalanceBeforeWei - [bigint]$runManifest.signerBalanceAfterWei
if ($totalFeeWei -ne $balanceDeltaWei) { throw "Receipt fee total does not equal the signer balance delta." }

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$bundleName = "scenario3-testnet-$safeRunId-$stamp"
$stagingDir = Join-Path $archiveDir $bundleName
$zipPath = Join-Path $archiveDir "$bundleName.zip"
$externalManifestPath = Join-Path $archiveDir "$bundleName.manifest.json"
if ((Test-Path $stagingDir) -or (Test-Path $zipPath) -or (Test-Path $externalManifestPath)) {
    throw "Archive target already exists: $bundleName"
}
New-Item -ItemType Directory -Force -Path $stagingDir | Out-Null

$included = @()
foreach ($file in Get-ChildItem -LiteralPath $evidenceDir -Recurse -File) {
    $relative = $file.FullName.Substring($evidenceDir.Length).TrimStart('\')
    $included += [PSCustomObject]@{ source = $file.FullName; target = "evidence\$relative" }
}
$sourceFiles = @(
    "script\collect_scenario3_testnet_gas.js",
    "script\freeze-scenario3-testnet-evidence.ps1",
    "script\lib\batch-proof.js",
    "script\lib\scenario3-benchmark.js",
    "script\lib\e2e-evidence.js",
    "contracts\Verifier.sol",
    "contracts\WesolowskiVDFV2.sol",
    "circuits\proof.circom",
    "artifacts\contracts\Verifier.sol\Groth16Verifier.json",
    "artifacts\contracts\WesolowskiVDFV2.sol\WesolowskiVDFV2.json",
    "script\lib\wesolowski-vdf.js",
    "build\zkp\proof.r1cs",
    "build\zkp\proof.sym",
    "build\zkp\proof_final.zkey",
    "build\zkp\proof_vkey.json",
    "build\zkp\proof_js\proof.wasm",
    "build\zkp\pot_final.ptau",
    "deployments\baseSepolia\Verifier.json",
    "deployments\baseSepolia\WesolowskiVDFV2.json",
    "hardhat.config.js",
    "package.json",
    "package-lock.json",
    "SCENARIO3_ENGINEERING_REPORT.md",
    "IMPLEMENTATION_REVISION_REPORT.md",
    "REPRODUCE.md"
)
foreach ($relative in $sourceFiles) {
    $source = Join-Path $projectRoot $relative
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "Missing source/artifact file: $relative" }
    $included += [PSCustomObject]@{ source = $source; target = "source-snapshot\$relative" }
}

$secretValues = @()
$envPath = Join-Path $projectRoot ".env"
if (Test-Path -LiteralPath $envPath) {
    $envLines = Get-Content -LiteralPath $envPath
    foreach ($key in @("RECLAIM_SECRET", "MY_PRIVATE_KEY", "BASE_SEPOLIA_RPC_URL", "ETHEREUM_SEPOLIA_RPC_URL")) {
        $line = $envLines | Where-Object { $_ -match "^$key=" } | Select-Object -First 1
        if ($line) {
            $value = ($line -split '=', 2)[1].Trim().Trim('"').Trim("'")
            if ($value.Length -ge 8) { $secretValues += $value }
        }
    }
}
foreach ($entry in $included) {
    if ([IO.Path]::GetExtension($entry.source) -notin @('.json','.csv','.md','.js','.ps1','.sol','.circom')) { continue }
    $content = Get-Content -Raw -LiteralPath $entry.source
    foreach ($secret in $secretValues) {
        if ($content.Contains($secret)) { throw "A configured secret was found in $($entry.target)" }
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

$bundleManifest = [PSCustomObject]@{
    schemaVersion = 1
    bundle = $bundleName
    runId = $safeRunId
    createdAtUtc = (Get-Date).ToUniversalTime().ToString("o")
    provenance = "OBSERVED_BASE_SEPOLIA_DEPLOYMENT_AND_VALID_INPUT_RECEIPTS"
    warning = "Gas evidence only. Three calls reuse one valid Groth16 calldata and one valid RSA-2048 Wesolowski proof; they are repeated gas observations, not independent proofs. VDF v2 supports sequential work, not physical or network latency."
    chainId = 84532
    signer = $runManifest.signer
    design = [PSCustomObject]@{ deploymentTransactions = $deployments.Count; verificationTransactions = 6; totalTransactions = (6 + $deployments.Count); uniqueGroth16Calldata = 1; uniqueWesolowskiVdfCalldata = 1 }
    contracts = [PSCustomObject]@{ groth16Verifier = $runManifest.preflight.contracts.batchGroth16Verifier.address; wesolowskiVdfVerifierV2 = $vdfDeployment.contractAddress }
    gasSummary = $runManifest.gasSummary
    totalFeeWei = $totalFeeWei.ToString()
    signerBalanceDeltaWei = $balanceDeltaWei.ToString()
    git = [PSCustomObject]@{ commit = "$gitCommit"; dirty = ($gitStatus.Count -gt 0) }
    files = $hashEntries
}
$bundleManifest | ConvertTo-Json -Depth 12 | Set-Content -Encoding UTF8 (Join-Path $stagingDir "SCENARIO3_TESTNET_BUNDLE_MANIFEST.json")
$bundleManifest | ConvertTo-Json -Depth 12 | Set-Content -Encoding UTF8 $externalManifestPath
Compress-Archive -LiteralPath $stagingDir -DestinationPath $zipPath -CompressionLevel Optimal
$zipHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $zipPath).Hash.ToLowerInvariant()

Write-Host "Scenario 3 ZIP:  $zipPath"
Write-Host "Manifest:        $externalManifestPath"
Write-Host "Included files:  $($hashEntries.Count)"
Write-Host "Total fee wei:   $totalFeeWei"
Write-Host "ZIP SHA-256:     $zipHash"
Write-Host "Staging retained at: $stagingDir"
