param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("local", "swarm")]
    [string]$Mode,
    [Parameter(Mandatory = $true)]
    [int]$Seed,
    [string]$Label = "superseded"
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$metricsDir = Join-Path $projectRoot "metrics"
$archiveRoot = Join-Path $projectRoot "archive"
$safeLabel = $Label -replace '[^a-zA-Z0-9_-]', '-'
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$destination = Join-Path $archiveRoot "scenario6-$Mode-seed$Seed-$safeLabel-$timestamp"
$names = @(
    "scenario6_${Mode}_routing_seed${Seed}.csv",
    "scenario6_${Mode}_weights_seed${Seed}.csv",
    "scenario6_${Mode}_recovery_${Seed}_manifest.json"
)
if ($Mode -eq "swarm") { $names += "scenario6_global_convergence_seed${Seed}.csv" }
$files = @($names | ForEach-Object {
    $candidate = Join-Path $metricsDir $_
    if (Test-Path -LiteralPath $candidate) { Get-Item -LiteralPath $candidate }
})
if ($files.Count -eq 0) { throw "No Scenario 6 $Mode artifacts found for seed $Seed" }
if (Test-Path -LiteralPath $destination) { throw "Archive destination already exists: $destination" }

New-Item -ItemType Directory -Path $destination | Out-Null
$inventory = @($files | ForEach-Object {
    [pscustomobject]@{ file = $_.Name; bytes = $_.Length; sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash.ToLowerInvariant() }
})
$inventory | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath (Join-Path $destination "inventory.json") -Encoding utf8
foreach ($file in $files) { Move-Item -LiteralPath $file.FullName -Destination (Join-Path $destination $file.Name) }
Write-Host "Archived $($files.Count) Scenario 6 $Mode artifact(s) for seed $Seed to:"
Write-Host "  $destination"
