param(
    [string]$Label = "pre-bounded-global-projection"
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$metricsDir = Join-Path $projectRoot "metrics"
$archiveRoot = Join-Path $projectRoot "archive"
$safeLabel = $Label -replace '[^a-zA-Z0-9_-]', '-'
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$destination = Join-Path $archiveRoot "scenario5-$safeLabel-$timestamp"

$patterns = @(
    "scenario5_dqn_sensitivity_seed*.csv",
    "scenario5_aggregation_robustness_seed*.csv",
    "scenario5_frl_convergence_seed*.csv",
    "scenario5_worker_trace_seed*.csv",
    "scenario5_tensor_robustness_seed*.csv",
    "scenario5_frl_checkpoints_seed*.json",
    "scenario5_summary_seed*.json",
    "scenario5_convergence_sensitivity_*_manifest.json"
)

$files = @($patterns | ForEach-Object { Get-ChildItem -LiteralPath $metricsDir -Filter $_ -File }) |
    Sort-Object FullName -Unique
if ($files.Count -eq 0) { throw "No Scenario 5 result files found in $metricsDir" }
if (Test-Path -LiteralPath $destination) { throw "Archive destination already exists: $destination" }

New-Item -ItemType Directory -Path $destination | Out-Null
$inventory = @($files | ForEach-Object {
    [pscustomobject]@{
        file = $_.Name
        bytes = $_.Length
        sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash.ToLowerInvariant()
    }
})
$inventory | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $destination "inventory.json") -Encoding utf8

foreach ($file in $files) {
    Move-Item -LiteralPath $file.FullName -Destination (Join-Path $destination $file.Name)
}

Write-Host "Archived $($files.Count) Scenario 5 files to:"
Write-Host "  $destination"
Write-Host "The metrics directory is ready for a clean Scenario 5 rerun."
