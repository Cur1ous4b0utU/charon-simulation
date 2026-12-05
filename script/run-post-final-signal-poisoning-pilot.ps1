param(
    [string]$RunId = "",
    [string]$EvaluationRunId = "",
    [switch]$Resume,
    [switch]$Smoke
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$config = "configs/post-final-training-signal-poisoning-pilot-v1.json"
$conditions = @("clean", "telemetry_inversion", "reward_sign_flip")
if ([string]::IsNullOrWhiteSpace($RunId)) {
    $RunId = if ($Smoke) { "training-signal-poisoning-training-smoke-01" }
        else { "training-signal-poisoning-training-pilot-01" }
}
if ([string]::IsNullOrWhiteSpace($EvaluationRunId)) {
    $EvaluationRunId = if ($Smoke) { "training-signal-poisoning-gate-smoke-01" }
        else { "training-signal-poisoning-gate-pilot-01" }
}

Push-Location $root
try {
    foreach ($condition in $conditions) {
        Write-Host "=== Post-final training-signal poisoning condition: $condition ==="
        $arguments = @(
            "script/train_v286_federated_sac.js",
            "--config", $config,
            "--run",
            "--federation-seeds", "781",
            "--poison-condition", $condition,
            "--run-id", $RunId
        )
        if ($Resume) { $arguments += "--resume" }
        if ($Smoke) { $arguments += @("--smoke", "--workers", "6", "--rounds", "2", "--transactions", "400") }
        & node @arguments
        if ($LASTEXITCODE -ne 0) { throw "Training-signal poisoning failed for $condition with exit code $LASTEXITCODE" }
    }

    $trainingRoot = Join-Path $root "evidence/post-final-training-signal-poisoning-training/$RunId"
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
    if ($LASTEXITCODE -ne 0) { throw "Training-signal poisoning evaluation failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
}
