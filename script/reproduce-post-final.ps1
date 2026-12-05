param(
    [ValidateSet("Verify", "Smoke", "Canonical")]
    [string]$Mode = "Verify",
    [string]$RunSuffix = "",
    [switch]$SkipTests
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $projectRoot

if (-not $RunSuffix) { $RunSuffix = (Get-Date).ToUniversalTime().ToString("yyyyMMdd-HHmmss") }

function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments)
    Write-Host "`n> $Program $($Arguments -join ' ')"
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program exited with code $LASTEXITCODE" }
}

Write-Host "CHARON one-command post-final reproduction"
Write-Host "  Mode:       $Mode"
Write-Host "  Project:    $projectRoot"
Write-Host "  Node:       $(& node --version)"
Write-Host "  npm:        $(& npm --version)"
Write-Host "  Git commit: $(& git rev-parse HEAD)"
Write-Host "  Dirty paths: $((& git status --porcelain).Count)"
Write-Host "  Public-chain transactions are never sent by this script."

if (-not $SkipTests) {
    Invoke-Checked node @("--test", "test/tensorAggregation.unit.test.js", "test/v29ByzantineAggregation.unit.test.js")
}

Invoke-Checked node @("script/audit_post_final_safe_gate_ood.js", "--smoke")
Invoke-Checked node @("script/audit_post_final_safe_gate_ood.js", "--smoke", "--config",
    "configs/post-final-safe-gate-conformal-v1.json")
Invoke-Checked node @("script/audit_v288_aggregation_operators.js", "--config",
    "configs/post-final-normalized-low-norm-aggregation-v1.json", "--smoke", "--diagnostic-seeds", "641")

if ($Mode -eq "Smoke") {
    Invoke-Checked node @("script/audit_post_final_safe_gate_ood.js", "--run", "--smoke",
        "--run-id", "safe-gate-ood-smoke-$RunSuffix")
    Invoke-Checked node @("script/audit_post_final_safe_gate_ood.js", "--run", "--smoke", "--config",
        "configs/post-final-safe-gate-conformal-v1.json", "--run-id", "safe-gate-conformal-smoke-$RunSuffix")
    Invoke-Checked node @("script/audit_v288_aggregation_operators.js", "--config",
        "configs/post-final-normalized-low-norm-aggregation-v1.json", "--run", "--smoke",
        "--diagnostic-seeds", "641", "--run-id", "normalized-low-norm-weiszfeld-smoke-$RunSuffix")
}

if ($Mode -eq "Canonical") {
    Invoke-Checked node @("script/audit_post_final_safe_gate_ood.js", "--run",
        "--resume", "--run-id", "safe-gate-ood-calibration-canonical-01")
    Invoke-Checked node @("script/audit_post_final_safe_gate_ood.js", "--run", "--resume", "--config",
        "configs/post-final-safe-gate-conformal-v1.json",
        "--run-id", "safe-gate-conformal-evaluation-canonical-01")
    Invoke-Checked node @("script/audit_v288_aggregation_operators.js", "--config",
        "configs/post-final-normalized-low-norm-aggregation-v1.json", "--run", "--resume",
        "--diagnostic-seeds", "641,642,643,644,645",
        "--run-id", "normalized-low-norm-weiszfeld-canonical-01")
}

Write-Host "`nPost-final reproduction workflow completed for mode $Mode."
