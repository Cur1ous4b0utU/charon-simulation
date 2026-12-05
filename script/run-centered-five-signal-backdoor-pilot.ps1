param(
    [switch]$Run,
    [switch]$Resume,
    [switch]$Smoke
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$config = "configs/post-final-centered-five-signal-backdoor-pilot-v1.json"
$conditions = @("clean", "telemetry_inversion", "reward_sign_flip", "targeted_backdoor")
$trainingRunId = if ($Smoke) { "centered-five-signal-backdoor-training-smoke-01" }
    else { "centered-five-signal-backdoor-training-pilot-01" }
$evaluationRunId = if ($Smoke) { "centered-five-signal-backdoor-gate-smoke-01" }
    else { "centered-five-signal-backdoor-gate-pilot-01" }

Push-Location $root
try {
    foreach ($condition in $conditions) {
        Write-Host "=== Centered-five semantic poisoning pilot: $condition ==="
        $arguments = @("script/train_v286_federated_sac.js", "--config", $config,
            "--federation-seeds", "1001", "--poison-condition", $condition,
            "--run-id", $trainingRunId)
        if ($Run) { $arguments += "--run" }
        if ($Resume) { $arguments += "--resume" }
        if ($Smoke) { $arguments += @("--smoke", "--workers", "6", "--rounds", "2", "--transactions", "400") }
        & node @arguments
        if ($LASTEXITCODE -ne 0) { throw "Semantic poisoning training failed: $condition" }
    }
    if (-not $Run) { return }
    $trainingRoot = Join-Path $root "evidence/post-final-centered-five-signal-backdoor-training/$trainingRunId"
    $arguments = @("script/evaluate_v291_feedback_byzantine.js", "--config", $config,
        "--run", "--training-dir", $trainingRoot, "--run-id", $evaluationRunId)
    if ($Resume) { $arguments += "--resume" }
    if ($Smoke) { $arguments += "--smoke" }
    & node @arguments
    if ($LASTEXITCODE -ne 0) { throw "Semantic poisoning evaluation failed" }
} finally {
    Pop-Location
}
