param(
    [string]$RunId = "adaptive-feedback-training-pilot-01",
    [string]$EvaluationRunId = "adaptive-feedback-gate-pilot-01",
    [switch]$Resume,
    [switch]$Smoke
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$config = "configs/post-final-adaptive-feedback-byzantine-pilot-v1.json"
$conditions = @("clean", "min_max", "min_sum")

Push-Location $root
try {
    foreach ($condition in $conditions) {
        Write-Host "=== Post-final adaptive feedback condition: $condition ==="
        $arguments = @(
            "script/train_v286_federated_sac.js",
            "--config", $config,
            "--run",
            "--federation-seeds", "771",
            "--poison-condition", $condition,
            "--run-id", $RunId
        )
        if ($Resume) { $arguments += "--resume" }
        if ($Smoke) { $arguments += @("--smoke", "--workers", "6", "--rounds", "2", "--transactions", "400") }
        & node @arguments
        if ($LASTEXITCODE -ne 0) { throw "Adaptive feedback training failed for $condition with exit code $LASTEXITCODE" }
    }

    $trainingRoot = Join-Path $root "evidence/post-final-adaptive-feedback-training/$RunId"
    $evaluationArguments = @(
        "script/evaluate_v291_feedback_byzantine.js",
        "--config", $config,
        "--run",
        "--training-dir", $trainingRoot,
        "--run-id", $EvaluationRunId
    )
    if ($Resume) { $evaluationArguments += "--resume" }
    if ($Smoke) { $evaluationArguments += "--smoke" }
    & node @evaluationArguments
    if ($LASTEXITCODE -ne 0) { throw "Adaptive feedback evaluation failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
}
