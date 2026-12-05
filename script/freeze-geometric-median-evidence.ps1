param(
    [string]$RunId = "scenario3-geometric-median-fraud-proof-canonical-01"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$runDir = Join-Path $root "evidence\scenario3\$RunId"
if (-not (Test-Path -LiteralPath $runDir -PathType Container)) {
    throw "Scenario 3 evidence directory not found: $runDir"
}
$summaryFile = Join-Path $runDir "summary.json"
$configFile = Join-Path $runDir "config.json"
if (-not (Test-Path -LiteralPath $summaryFile) -or -not (Test-Path -LiteralPath $configFile)) {
    throw "Incomplete Scenario 3 evidence: summary.json and config.json are required"
}
$summary = Get-Content -Raw -LiteralPath $summaryFile | ConvertFrom-Json
if ($summary.verifiedProofs -ne ($summary.measuredBundles * 4)) {
    throw "Refusing to freeze incomplete evidence: verifiedProofs=$($summary.verifiedProofs)"
}
$checksumFile = Join-Path $runDir "SHA256SUMS.json"
if (Test-Path -LiteralPath $checksumFile) {
    throw "Evidence is already frozen: $checksumFile"
}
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
    measuredBundles = $summary.measuredBundles
    verifiedProofs = $summary.verifiedProofs
    claimScope = "optimistic fixed-point geometric-median fraud proof under data availability"
    files = $entries
}
$json = $frozen | ConvertTo-Json -Depth 8
[IO.File]::WriteAllText($checksumFile, $json + [Environment]::NewLine, [Text.UTF8Encoding]::new($false))
Write-Host "Frozen Scenario 3 evidence: $runDir"
Write-Host "Checksum manifest: $checksumFile"
