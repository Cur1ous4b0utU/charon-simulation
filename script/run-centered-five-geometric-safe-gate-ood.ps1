param(
    [ValidateSet("Calibration", "Evaluation", "All")]
    [string]$Stage = "All",
    [switch]$Run,
    [switch]$Resume
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$projectRoot = Split-Path -Parent $PSScriptRoot
$auditScript = Join-Path $projectRoot "script\audit_post_final_safe_gate_ood.js"
$calibrationConfig = Join-Path $projectRoot "configs\post-final-centered-five-geometric-safe-gate-calibration-v1.json"
$evaluationConfig = Join-Path $projectRoot "configs\post-final-centered-five-geometric-safe-gate-conformal-v1.json"
$calibrationSummary = Join-Path $projectRoot "evidence\post-final-centered-five-geometric-safe-gate-ood\centered-five-geometric-safe-gate-calibration-canonical-01\summary.json"

function Invoke-SafeGateStage {
    param([string]$Name, [string]$Config)
    Write-Host "=== Centered-five geometric-median safe-gate/OOD: $Name ==="
    $arguments = @($auditScript, "--config", $Config)
    if ($Run) { $arguments += "--run" }
    if ($Resume) { $arguments += "--resume" }
    & node @arguments
    if ($LASTEXITCODE -ne 0) { throw "$Name stage exited with code $LASTEXITCODE" }
}

if ($Stage -in @("Calibration", "All")) {
    Invoke-SafeGateStage -Name "stage 1 calibration (seeds 821-830)" -Config $calibrationConfig
}

if ($Stage -in @("Evaluation", "All")) {
    if ($Run -and -not (Test-Path -LiteralPath $calibrationSummary)) {
        throw "Stage 2 is blocked until the completed stage-1 summary exists: $calibrationSummary"
    }
    if (-not $Run -and $Stage -eq "All" -and -not (Test-Path -LiteralPath $calibrationSummary)) {
        Write-Host "Stage 2 preflight deferred until stage 1 is complete."
    } else {
        Invoke-SafeGateStage -Name "stage 2 frozen conformal evaluation (seeds 831-840)" -Config $evaluationConfig
    }
}

