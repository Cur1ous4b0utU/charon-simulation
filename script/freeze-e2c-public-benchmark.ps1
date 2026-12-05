param(
    [string]$BenchmarkId = "e2c-public-benchmark-canonical-01"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$safeId = $BenchmarkId -replace '[^a-zA-Z0-9_-]', '_'
$directory = Join-Path $root "evidence\e2c-benchmark\$safeId"
$manifestFile = Join-Path $directory "benchmark-manifest.json"
$summaryFile = Join-Path $directory "summary.json"
$checksumFile = Join-Path $directory "SHA256SUMS.json"
if (Test-Path -LiteralPath $checksumFile) { throw "Benchmark is already frozen: $checksumFile" }
foreach ($required in @($manifestFile, $summaryFile,
    (Join-Path $directory "trial-metrics.csv"),
    (Join-Path $directory "operation-breakdown.csv"),
    (Join-Path $directory "amortized-gas.csv"),
    (Join-Path $directory "plots\e2c_public_testnet_benchmark.pdf"),
    (Join-Path $directory "plots\e2c_public_testnet_benchmark.png"))) {
    if (-not (Test-Path -LiteralPath $required -PathType Leaf)) { throw "Missing benchmark artifact: $required" }
}
$manifest = Get-Content -Raw -LiteralPath $manifestFile | ConvertFrom-Json
$summary = Get-Content -Raw -LiteralPath $summaryFile | ConvertFrom-Json
if ($manifest.status -ne "COMPLETE" -or $manifest.completedTrials -ne $manifest.requestedTrials -or
    $summary.status -ne "COMPLETE" -or $summary.successes -ne $summary.trials) {
    throw "Benchmark is incomplete or contains a failed trial."
}
$children = @()
foreach ($trial in $manifest.trials | Sort-Object trial) {
    $trialDir = Join-Path $root "evidence\e2c-public\$($trial.runId)"
    $trialChecksum = Join-Path $trialDir "SHA256SUMS.json"
    if (-not (Test-Path -LiteralPath $trialChecksum -PathType Leaf)) {
        throw "Trial is not independently verified/frozen: $($trial.runId)"
    }
    $children += [pscustomobject]@{
        trial = $trial.trial
        runId = $trial.runId
        checksumManifest = $trialChecksum.Substring($root.Length).TrimStart([char[]]"\/").Replace("\", "/")
        checksumManifestSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $trialChecksum).Hash.ToLowerInvariant()
    }
}
$files = Get-ChildItem -LiteralPath $directory -File -Recurse |
    Where-Object { $_.FullName -ne $checksumFile } |
    Sort-Object FullName |
    ForEach-Object {
        [pscustomobject]@{
            path = $_.FullName.Substring($directory.Length).TrimStart([char[]]"\/").Replace("\", "/")
            sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash.ToLowerInvariant()
            bytes = $_.Length
        }
    }
$frozen = [ordered]@{
    schemaVersion = 1
    benchmarkId = $safeId
    frozenAtUtc = [DateTime]::UtcNow.ToString("o")
    status = "FROZEN_COMPLETE"
    trials = $summary.trials
    successes = $summary.successes
    successRate = $summary.successRate
    measurement = $summary.measurement
    warning = $summary.warning
    childEvidence = $children
    files = $files
}
[IO.File]::WriteAllText($checksumFile,
    ($frozen | ConvertTo-Json -Depth 12) + [Environment]::NewLine,
    [Text.UTF8Encoding]::new($false))
Write-Host "Frozen E2C public benchmark: $directory"
Write-Host "Trials: $($summary.successes)/$($summary.trials); checksum manifest: $checksumFile"
