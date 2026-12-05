param(
    [string]$RunId = "",
    [string]$EvaluationRunId = "",
    [switch]$Resume,
    [switch]$Smoke
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$config = "configs/post-final-centered-five-geometric-median-federated-pilot-v1.json"
if ([string]::IsNullOrWhiteSpace($RunId)) {
    $RunId = if ($Smoke) { "centered-five-geometric-median-training-smoke-01" }
        else { "centered-five-geometric-median-training-pilot-01" }
}
if ([string]::IsNullOrWhiteSpace($EvaluationRunId)) {
    $EvaluationRunId = if ($Smoke) { "centered-five-geometric-median-gate-smoke-01" }
        else { "centered-five-geometric-median-gate-pilot-01" }
}

Push-Location $root
try {
    $trainingArguments = @(
        "script/train_v286_federated_sac.js",
        "--config", $config,
        "--run",
        "--federation-seeds", "801",
        "--run-id", $RunId
    )
    if ($Resume) { $trainingArguments += "--resume" }
    if ($Smoke) { $trainingArguments += @("--smoke", "--workers", "6", "--rounds", "2", "--transactions", "400") }
    & node @trainingArguments
    if ($LASTEXITCODE -ne 0) { throw "Centered-five geometric-median training failed with exit code $LASTEXITCODE" }

    $trainingRoot = Join-Path $root "evidence/scenario5-centered-five-geometric/$RunId"
    $evaluationArguments = @(
        "script/evaluate_v28_cumulative_sac.js",
        "--config", $config,
        "--run",
        "--pilot",
        "--algorithm-seeds", "801",
        "--environment-seeds", "811",
        "--training-dir", $trainingRoot,
        "--run-id", $EvaluationRunId
    )
    if ($Resume) { $evaluationArguments += "--resume" }
    if ($Smoke) { $evaluationArguments += "--smoke" }
    & node @evaluationArguments
    if ($LASTEXITCODE -ne 0) { throw "Centered-five geometric-median evaluation failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
}
