param(
    [string]$RunId = "v292-byzantine-robustness-training-development-01",
    [string]$EvaluationRunId = "v292-byzantine-robustness-gate-development-01",
    [switch]$Resume,
    [switch]$Smoke
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$config = "configs/protocol-v2.9.2-byzantine-robustness-ensemble.json"
$conditions = @("clean", "sign_flip", "model_replacement", "alie")
$seeds = "351,352,353,354,355"

Push-Location $root
try {
    foreach ($condition in $conditions) {
        Write-Host "=== V2.9.2 condition: $condition ==="
        $arguments = @(
            "script/train_v286_federated_sac.js",
            "--config", $config,
            "--run", "--resume",
            "--federation-seeds", $seeds,
            "--poison-condition", $condition,
            "--run-id", $RunId
        )
        if ($Smoke) { $arguments += @("--smoke", "--workers", "6", "--rounds", "2", "--transactions", "400") }
        & node @arguments
        if ($LASTEXITCODE -ne 0) { throw "V2.9.2 training failed for $condition with exit code $LASTEXITCODE" }
    }

    $trainingRoot = Join-Path $root "evidence/scenario5-v291/$RunId"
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
    if ($LASTEXITCODE -ne 0) { throw "V2.9.2 crossed evaluation failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
}
