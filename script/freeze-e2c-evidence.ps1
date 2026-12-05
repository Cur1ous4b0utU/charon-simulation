param(
    [string]$RunId = "e2c-public-vertical-slice-01"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$safeRunId = $RunId -replace '[^a-zA-Z0-9_-]', '_'
$runDir = Join-Path $root "evidence\e2c-public\$safeRunId"
$evidenceFile = Join-Path $runDir "evidence.json"
$checkpointFile = Join-Path $runDir "checkpoint.json"
$verificationFile = Join-Path $runDir "verification.json"
$checksumFile = Join-Path $runDir "SHA256SUMS.json"
foreach ($required in @($evidenceFile, $checkpointFile, $verificationFile)) {
    if (-not (Test-Path -LiteralPath $required -PathType Leaf)) { throw "Missing required file: $required" }
}
if (Test-Path -LiteralPath $checksumFile) { throw "Evidence is already frozen: $checksumFile" }
$evidence = Get-Content -Raw -LiteralPath $evidenceFile | ConvertFrom-Json
$checkpoint = Get-Content -Raw -LiteralPath $checkpointFile | ConvertFrom-Json
$verification = Get-Content -Raw -LiteralPath $verificationFile | ConvertFrom-Json
if ($evidence.status -ne "E2C_PUBLIC_VERTICAL_SLICE_PASS" -or
    $checkpoint.status -ne "E2C_PUBLIC_VERTICAL_SLICE_PASS" -or
    $verification.status -ne "VERIFIED_FOR_FREEZE") {
    throw "Evidence, checkpoint, and verification must all be complete PASS records."
}
if ($verification.receiptCount -ne 10 -or $verification.routeStatus -ne 5 -or
    -not $verification.destinationApplicationMatched) {
    throw "On-chain verification record is incomplete."
}
$entries = Get-ChildItem -LiteralPath $runDir -File -Recurse |
    Where-Object { $_.FullName -ne $checksumFile } |
    Sort-Object FullName |
    ForEach-Object {
        [pscustomobject]@{
            path = $_.FullName.Substring($runDir.Length).TrimStart([char[]]"\/").Replace("\", "/")
            sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash.ToLowerInvariant()
            bytes = $_.Length
        }
    }
$manifest = [ordered]@{
    schemaVersion = 1
    runId = $safeRunId
    frozenAtUtc = [DateTime]::UtcNow.ToString("o")
    status = $evidence.status
    provenance = "PUBLIC_BASE_SEPOLIA_TO_ETHEREUM_SEPOLIA_THRESHOLD_ATTESTED_VERTICAL_SLICE"
    trustScope = $evidence.trustStatement
    receiptCount = $verification.receiptCount
    proposalStatus = $verification.proposalStatus
    routeStatus = $verification.routeStatus
    destinationApplicationMatched = $verification.destinationApplicationMatched
    gasByChain = $verification.gasByChain
    files = $entries
}
[IO.File]::WriteAllText($checksumFile,
    ($manifest | ConvertTo-Json -Depth 12) + [Environment]::NewLine,
    [Text.UTF8Encoding]::new($false))
Write-Host "Frozen E2C public-testnet evidence: $runDir"
Write-Host "Checksum manifest: $checksumFile"
