param(
    [ValidateSet("Training", "Evaluation", "All")]
    [string]$Stage = "All",
    [string]$TrainingRunId = "centered-five-geometric-feedback-training-pilot-01",
    [string]$EvaluationRunId = "centered-five-geometric-feedback-gate-pilot-01",
    [string[]]$Conditions = @("clean", "sign_flip", "model_replacement", "alie",
        "normalized", "low_norm_collusion", "min_max", "min_sum"),
    [switch]$Run,
    [switch]$Resume,
    [switch]$Smoke
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$config = "configs/post-final-centered-five-geometric-feedback-byzantine-pilot-v1.json"
$canonicalConditions = @("clean", "sign_flip", "model_replacement", "alie",
    "normalized", "low_norm_collusion", "min_max", "min_sum")

foreach ($condition in $Conditions) {
    if ($canonicalConditions -notcontains $condition) { throw "Unsupported feedback condition: $condition" }
}
if ($Stage -ne "Training" -and $Conditions.Count -ne $canonicalConditions.Count) {
    throw "A condition subset is allowed only with -Stage Training; evaluation requires all eight paired conditions"
}

Push-Location $root
try {
    if ($Stage -in @("Training", "All")) {
        foreach ($condition in $Conditions) {
            Write-Host "=== Centered-five geometric feedback condition: $condition ==="
            $arguments = @(
                "script/train_v286_federated_sac.js",
                "--config", $config,
                "--federation-seeds", "851",
                "--poison-condition", $condition,
                "--run-id", $TrainingRunId
            )
            if ($Run) { $arguments += "--run" }
            if ($Resume) { $arguments += "--resume" }
            if ($Smoke) { $arguments += @("--smoke", "--workers", "6", "--rounds", "2", "--transactions", "400") }
            & node @arguments
            if ($LASTEXITCODE -ne 0) {
                throw "Centered-five feedback training failed for $condition with exit code $LASTEXITCODE"
            }
        }
    }

    if ($Stage -in @("Evaluation", "All")) {
        if (-not $Run) {
            Write-Host "Evaluation preflight deferred until all eight frozen condition actors exist (add -Run after training is complete)."
            return
        }
        $trainingRoot = Join-Path $root "evidence/post-final-centered-five-geometric-feedback-training/$TrainingRunId"
        $arguments = @(
            "script/evaluate_v291_feedback_byzantine.js",
            "--config", $config,
            "--run",
            "--training-dir", $trainingRoot,
            "--run-id", $EvaluationRunId
        )
        if ($Resume) { $arguments += "--resume" }
        if ($Smoke) { $arguments += "--smoke" }
        & node @arguments
        if ($LASTEXITCODE -ne 0) {
            throw "Centered-five feedback evaluation failed with exit code $LASTEXITCODE"
        }
    }
} finally {
    Pop-Location
}
