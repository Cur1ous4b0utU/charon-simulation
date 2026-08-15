param(
    [switch]$Run,
    [switch]$Resume,
    [string]$RunId = "intrinsic-four-optimistic-verification-audit-01"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Output = Join-Path $Root "evidence\review-phase8-optimistic-verification\$RunId"
$RunFlag = @()
if ($Run) { $RunFlag = @("--run") }

Write-Host "=== Phase 8: signed BigInt/circuit agreement ==="
& node (Join-Path $PSScriptRoot "run_review_phase8_circuit_agreement.js") @RunFlag --output-dir $Output
if ($LASTEXITCODE -ne 0) { throw "Phase-8 circuit agreement failed" }

Write-Host "=== Phase 8: Solidity int256 agreement ==="
& node (Join-Path $PSScriptRoot "run_review_phase8_contract_agreement.js") @RunFlag --output-dir $Output
if ($LASTEXITCODE -ne 0) { throw "Phase-8 contract agreement failed" }

Write-Host "=== Phase 8: intrinsic-four commitment graph ==="
$Args = @("--run-id", $RunId)
if ($Run) { $Args += "--run" }
if ($Resume) { $Args += "--resume" }
& node (Join-Path $PSScriptRoot "audit_review_phase8_optimistic_verification.js") @Args
if ($LASTEXITCODE -ne 0) { throw "Phase-8 commitment-graph audit failed" }
