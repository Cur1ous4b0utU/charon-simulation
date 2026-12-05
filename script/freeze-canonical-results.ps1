param(
    [string]$Label = "control-plane-canonical"
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$metricsDir = Join-Path $projectRoot "metrics"
$archiveDir = Join-Path $projectRoot "archive"
$planPath = Join-Path $projectRoot "configs\analysis-plan.json"

if (-not (Test-Path $planPath)) {
    throw "Missing canonical analysis plan: $planPath"
}

$plan = Get-Content -Raw $planPath | ConvertFrom-Json
$safeLabel = $Label -replace '[^a-zA-Z0-9_-]', '_'
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$bundleName = "$safeLabel-$stamp"
$stagingDir = Join-Path $archiveDir $bundleName
$zipPath = Join-Path $archiveDir "$bundleName.zip"
$manifestPath = Join-Path $archiveDir "$bundleName.manifest.json"

if ((Test-Path $stagingDir) -or (Test-Path $zipPath) -or (Test-Path $manifestPath)) {
    throw "Archive target already exists for $bundleName"
}

$relativeFiles = [System.Collections.Generic.List[string]]::new()
function Add-RequiredFile([string]$RelativePath) {
    $absolutePath = Join-Path $projectRoot $RelativePath
    if (-not (Test-Path -LiteralPath $absolutePath -PathType Leaf)) {
        throw "Missing canonical artifact: $RelativePath"
    }
    $script:relativeFiles.Add($RelativePath)
}

foreach ($seed in @($plan.scenario1.seeds)) {
    Add-RequiredFile "metrics\scenario1_common_workload_seed$seed.json"
    Add-RequiredFile "metrics\scenario1_charon_routing_seed$seed.csv"
    Add-RequiredFile "metrics\scenario1_acheron_routing_seed$seed.csv"
    Add-RequiredFile "metrics\scenario1_charon_weights_seed$seed.csv"
    Add-RequiredFile "metrics\scenario1_acheron_weights_seed$seed.csv"
    Add-RequiredFile "metrics\scenario1_common_workload_${seed}_manifest.json"
}

foreach ($seed in @($plan.scenario4.seeds)) {
    Add-RequiredFile "metrics\scenario4_single_loop_routing_v2_seed$seed.csv"
    Add-RequiredFile "metrics\scenario4_single_loop_weights_v2_seed$seed.csv"
    Add-RequiredFile "metrics\scenario4_single_loop_v2_${seed}_manifest.json"
}

foreach ($seed in @($plan.scenario6.seeds)) {
    foreach ($mode in @("local", "swarm")) {
        Add-RequiredFile "metrics\scenario6_${mode}_routing_seed$seed.csv"
        Add-RequiredFile "metrics\scenario6_${mode}_weights_seed$seed.csv"
        Add-RequiredFile "metrics\scenario6_${mode}_recovery_${seed}_manifest.json"
    }
    Add-RequiredFile "metrics\scenario6_global_convergence_seed$seed.csv"
}

foreach ($relativePath in @(
    "metrics\publication_multiseed_summary.csv",
    "metrics\publication_multiseed_summary.json",
    "configs\analysis-plan.json",
    "configs\seeds.json",
    "configs\reference-scope-reset.json",
    "script\scenario1_common_workload.js",
    "script\lib\scenario1-common.js",
    "script\scenario4_single_loop.js",
    "script\scenario6_weight_recovery.js",
    "script\run-multiseed.ps1",
    "script\analyze_multiseed.py",
    "script\DQNAgent.js",
    "script\rng.js",
    "script\lib\maut.js",
    "REPRODUCE.md",
    "IMPLEMENTATION_REVISION_REPORT.md",
    "package.json",
    "package-lock.json",
    "requirements.txt"
)) {
    Add-RequiredFile $relativePath
}

New-Item -ItemType Directory -Path $stagingDir | Out-Null
$hashEntries = @()
foreach ($relativePath in $relativeFiles) {
    $source = Join-Path $projectRoot $relativePath
    $destination = Join-Path $stagingDir $relativePath
    $destinationParent = Split-Path -Parent $destination
    if (-not (Test-Path $destinationParent)) {
        New-Item -ItemType Directory -Force -Path $destinationParent | Out-Null
    }
    Copy-Item -LiteralPath $source -Destination $destination
    $item = Get-Item -LiteralPath $source
    $hashEntries += [PSCustomObject]@{
        path = $relativePath.Replace("\", "/")
        bytes = $item.Length
        sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $source).Hash.ToLowerInvariant()
    }
}

$previousErrorAction = $ErrorActionPreference
$ErrorActionPreference = "Continue"
$gitCommit = (& git -C $projectRoot rev-parse HEAD 2>$null)
$gitStatus = @(& git -C $projectRoot status --porcelain --untracked-files=normal 2>$null)
$ErrorActionPreference = $previousErrorAction
$gitDirty = $gitStatus.Count -gt 0

$manifest = [PSCustomObject]@{
    schemaVersion = 1
    bundle = $bundleName
    createdAtUtc = (Get-Date).ToUniversalTime().ToString("o")
    purpose = "Canonical synthetic control-plane results; not physical or public-testnet latency evidence"
    provenance = @("SYNTHETIC_COMMON_WORKLOAD", "SYNTHETIC", "EMULATED_LOCAL")
    analysisPlan = $plan
    git = [PSCustomObject]@{ commit = "$gitCommit"; dirty = $gitDirty }
    environment = [PSCustomObject]@{
        hostname = $env:COMPUTERNAME
        os = [System.Environment]::OSVersion.VersionString
        powershell = $PSVersionTable.PSVersion.ToString()
        node = (& node --version)
    }
    files = $hashEntries
}

$internalManifest = Join-Path $stagingDir "CANONICAL_RESULTS_MANIFEST.json"
$manifest | ConvertTo-Json -Depth 12 | Set-Content -Encoding UTF8 $internalManifest
$manifest | ConvertTo-Json -Depth 12 | Set-Content -Encoding UTF8 $manifestPath

Compress-Archive -LiteralPath $stagingDir -DestinationPath $zipPath -CompressionLevel Optimal
$zipHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $zipPath).Hash.ToLowerInvariant()

Write-Host "Canonical bundle: $zipPath"
Write-Host "Manifest:        $manifestPath"
Write-Host "Files:           $($hashEntries.Count)"
Write-Host "ZIP SHA-256:     $zipHash"
Write-Host "Staging copy retained at: $stagingDir"
