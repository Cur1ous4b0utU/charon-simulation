param(
    [Parameter(Mandatory = $true)]
    [string]$RunId
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$runDir = Join-Path $root "evidence\scenario3\$RunId"
if (-not (Test-Path -LiteralPath $runDir -PathType Container)) {
    throw "Geometric-median testnet evidence directory not found: $runDir"
}

$manifestPath = Join-Path $runDir "manifest.json"
$checkpointPath = Join-Path $runDir "checkpoint.json"
$proofPath = Join-Path $runDir "proof_records.json"
$receiptPath = Join-Path $runDir "transaction_receipts.json"
foreach ($required in @($manifestPath, $checkpointPath, $proofPath, $receiptPath)) {
    if (-not (Test-Path -LiteralPath $required -PathType Leaf)) { throw "Missing required evidence file: $required" }
}

$manifest = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
$checkpoint = Get-Content -Raw -LiteralPath $checkpointPath | ConvertFrom-Json
$proofs = Get-Content -Raw -LiteralPath $proofPath | ConvertFrom-Json
$receipts = Get-Content -Raw -LiteralPath $receiptPath | ConvertFrom-Json
$expectedProofs = [int]$manifest.countPerChallengeType * 4
$expectedReceipts = 1 + (2 * $expectedProofs)

if ($manifest.status -ne "COMPLETE" -or $checkpoint.status -ne "COMPLETE") {
    throw "Manifest/checkpoint is not COMPLETE."
}
if ($manifest.chainId -ne 84532 -or $manifest.provenance -ne "OBSERVED_BASE_SEPOLIA_GEOMETRIC_MEDIAN_CHALLENGE_RESOLUTION_RECEIPTS") {
    throw "Unexpected network or provenance."
}
if ($proofs.Count -ne $expectedProofs -or $manifest.verifiedProofs -ne $expectedProofs) {
    throw "Expected $expectedProofs verified proof records; found $($proofs.Count)."
}
if ($receipts.Count -ne $expectedReceipts) {
    throw "Expected $expectedReceipts proposal/challenge/resolution receipts; found $($receipts.Count)."
}
if (@($receipts | Where-Object { $_.status -ne 1 -or -not $_.executionConfirmedByReceipt }).Count -ne 0) {
    throw "At least one execution is not confirmed by a successful indexed receipt."
}
if (@($proofs | Where-Object { -not $_.offchainVerified -or -not $_.deployedVerifierStaticCall -or -not $_.proof -or -not $_.resolveCalldata }).Count -ne 0) {
    throw "At least one proof record lacks proof material or verification evidence."
}
foreach ($kind in @("initial", "distance", "inverse", "coordinate")) {
    if (@($proofs | Where-Object kind -eq $kind).Count -ne [int]$manifest.countPerChallengeType) {
        throw "Unexpected proof count for $kind."
    }
    if (@($receipts | Where-Object component -eq "${kind}_challenge").Count -ne [int]$manifest.countPerChallengeType -or
        @($receipts | Where-Object component -eq "${kind}_resolution").Count -ne [int]$manifest.countPerChallengeType) {
        throw "Unexpected receipt count for $kind."
    }
}
$deployments = $manifest.deployments
$allTransactions = @($deployments + $receipts)
if (@($allTransactions | Where-Object status -ne 1).Count -ne 0) { throw "At least one deployment or execution transaction failed." }
if (@($allTransactions | Group-Object transactionHash | Where-Object Count -ne 1).Count -ne 0) { throw "Duplicate transaction hashes found." }

$totalFees = [bigint]0
foreach ($record in $allTransactions) { $totalFees += [bigint]$record.totalFeeWei }
$balanceDelta = [bigint]$manifest.signerBalanceBeforeWei - [bigint]$manifest.signerBalanceAfterWei
$accountingResidual = [bigint]$manifest.signerBalanceAfterWei + $totalFees + [bigint]$manifest.proposalBondWei - [bigint]$manifest.signerBalanceBeforeWei
if ($totalFees -ne [bigint]$manifest.totalObservedFeeWei -or $accountingResidual -ne [bigint]$manifest.accountingResidualWei) {
    throw "Receipt fee or explicitly reported balance-residual accounting is inconsistent."
}

$checksumPath = Join-Path $runDir "SHA256SUMS.json"
if (Test-Path -LiteralPath $checksumPath) { throw "Evidence is already frozen: $checksumPath" }
$entries = Get-ChildItem -LiteralPath $runDir -File -Recurse |
    Sort-Object FullName |
    ForEach-Object {
        [pscustomobject]@{
            path = $_.FullName.Substring($runDir.Length).TrimStart([char[]]"\/").Replace("\", "/")
            sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash.ToLowerInvariant()
            bytes = $_.Length
        }
    }
$frozen = [ordered]@{
    schemaVersion = 1
    runId = $RunId
    frozenAtUtc = [DateTime]::UtcNow.ToString("o")
    chainId = 84532
    expectedProofs = $expectedProofs
    verifiedProofs = $proofs.Count
    transactionReceipts = $receipts.Count
    deploymentTransactions = $deployments.Count
    claimScope = "observed Base Sepolia deployment and challenge-resolution feasibility for the optimistic fixed-point geometric-median proof profile"
    files = $entries
}
[IO.File]::WriteAllText($checksumPath, ($frozen | ConvertTo-Json -Depth 8) + [Environment]::NewLine, [Text.UTF8Encoding]::new($false))
Write-Host "Frozen geometric-median testnet evidence: $runDir"
Write-Host "Checksum manifest: $checksumPath"
