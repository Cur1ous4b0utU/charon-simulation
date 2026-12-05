param(
    [ValidateSet("Baselines", "OOD", "Byzantine", "Summary", "All")]
    [string]$Stage = "All",
    [switch]$Run,
    [switch]$Resume
)
$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest
$root = Split-Path -Parent $PSScriptRoot

function Invoke-NodeStage([string]$Label, [string[]]$Arguments) {
    Write-Host "=== $Label ==="
    if ($Run) { $Arguments += "--run" }
    if ($Resume) { $Arguments += "--resume" }
    & node @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Label exited with code $LASTEXITCODE" }
}

Push-Location $root
try {
    if ($Stage -in @("Baselines", "All")) {
        Invoke-NodeStage "one-time independent-baseline validation" @(
            "script/evaluate_centered_five_independent_baselines.js",
            "--config", "configs/centered-five-independent-baseline-validation-v1.json",
            "--run-id", "centered-five-independent-baseline-validation-01")
    }
    if ($Stage -in @("OOD", "All")) {
        Invoke-NodeStage "one-time calibrated OOD validation" @(
            "script/audit_post_final_safe_gate_ood.js",
            "--config", "configs/centered-five-safe-gate-ood-validation-v1.json",
            "--run-id", "centered-five-safe-gate-ood-validation-01")
    }
    if ($Stage -in @("Byzantine", "All")) {
        Invoke-NodeStage "one-time feedback Byzantine validation" @(
            "script/evaluate_v291_feedback_byzantine.js",
            "--config", "configs/centered-five-geometric-feedback-validation-v1.json",
            "--run-id", "centered-five-geometric-feedback-validation-01")
    }
    if ($Stage -in @("Summary", "All")) {
        & node "script/summarize_centered_five_validation.js"
        if ($LASTEXITCODE -ne 0) { throw "Composite validation summary exited with code $LASTEXITCODE" }
    }
} finally { Pop-Location }
