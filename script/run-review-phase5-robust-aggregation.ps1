param(
    [ValidateSet("All", "Local", "Aggregation", "Evaluation")]
    [string]$Stage = "All",
    [switch]$Run,
    [switch]$Resume,
    [switch]$Smoke,
    [switch]$Confirmation,
    [string]$ConfirmationConfig = "configs/review-phase5-robust-aggregation-confirmation-v1.json",
    [string]$RunId = "",
    [Nullable[int]]$DiagnosticSeed = $null,
    [Nullable[int]]$Workers = $null,
    [Nullable[int]]$Rounds = $null,
    [Nullable[int]]$Transactions = $null
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$nodeArguments = @(
    "script/audit_review_phase5_robust_aggregation.js",
    "--config", "configs/review-phase5-robust-aggregation-v1.json",
    "--stage", $Stage.ToLowerInvariant()
)
if ($Run) { $nodeArguments += "--run" }
if ($Resume) { $nodeArguments += "--resume" }
if ($Smoke) { $nodeArguments += "--smoke" }
if ($Confirmation) {
    $nodeArguments += @("--confirmation", "--confirmation-config", $ConfirmationConfig)
}
if ($RunId) { $nodeArguments += @("--run-id", $RunId) }
if ($null -ne $DiagnosticSeed) { $nodeArguments += @("--diagnostic-seed", [string]$DiagnosticSeed) }
if ($null -ne $Workers) { $nodeArguments += @("--workers", [string]$Workers) }
if ($null -ne $Rounds) { $nodeArguments += @("--rounds", [string]$Rounds) }
if ($null -ne $Transactions) { $nodeArguments += @("--transactions", [string]$Transactions) }

Push-Location $projectRoot
try {
    & node @nodeArguments
    if ($LASTEXITCODE -ne 0) { throw "Phase-5 robust-aggregation runner exited with code $LASTEXITCODE" }
} finally {
    Pop-Location
}
