param(
    [string]$RunId = "v291-feedback-byzantine-training-pilot-01",
    [string]$EvaluationRunId = "v291-feedback-byzantine-gate-pilot-01",
    [switch]$Resume,
    [switch]$Smoke
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$config = "configs/protocol-v2.9.1-feedback-aware-byzantine-pilot.json"
$conditions = @("clean", "sign_flip", "model_replacement", "alie")

Push-Location $root
try {
    foreach ($condition in $conditions) {
        Write-Host "=== V2.9.1 condition: $condition ==="
        $arguments = @(
            "script/train_v286_federated_sac.js",
            "--config", $config,
            "--run",
            "--federation-seeds", "351",
            "--poison-condition", $condition,
            "--run-id", $RunId
        )
        if ($Resume) { $arguments += "--resume" }
        if ($Smoke) { $arguments += @("--smoke", "--workers", "6", "--rounds", "2", "--transactions", "400") }
        & node @arguments
        if ($LASTEXITCODE -ne 0) { throw "V2.9.1 training failed for $condition with exit code $LASTEXITCODE" }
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
    if ($LASTEXITCODE -ne 0) { throw "V2.9.1 frozen evaluation failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
}
