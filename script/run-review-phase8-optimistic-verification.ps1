param(
    [switch]$Run,
    [switch]$Resume,
    [string]$RunId = "intrinsic-four-optimistic-verification-audit-01",
    [string]$Config = "configs/review-phase8-intrinsic-four-optimistic-verification-v1.json"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Output = Join-Path $Root "evidence\review-phase8-optimistic-verification\$RunId"
$ConfigPath = Join-Path $Root $Config
$ProtocolVersion = (Get-Content -Raw -LiteralPath $ConfigPath | ConvertFrom-Json).protocolVersion
$RunFlag = @()
if ($Run) { $RunFlag = @("--run") }

Write-Host "=== Phase 8: signed BigInt/circuit agreement ==="
& node (Join-Path $PSScriptRoot "run_review_phase8_circuit_agreement.js") @RunFlag --output-dir $Output --protocol-version $ProtocolVersion
if ($LASTEXITCODE -ne 0) { throw "Phase-8 circuit agreement failed" }

Write-Host "=== Phase 8: Solidity int256 agreement ==="
& node (Join-Path $PSScriptRoot "run_review_phase8_contract_agreement.js") @RunFlag --output-dir $Output --protocol-version $ProtocolVersion
if ($LASTEXITCODE -ne 0) { throw "Phase-8 contract agreement failed" }

Write-Host "=== Phase 8: intrinsic-four commitment graph ==="
$Args = @("--config", $ConfigPath, "--run-id", $RunId)
if ($Run) { $Args += "--run" }
if ($Resume) { $Args += "--resume" }
& node (Join-Path $PSScriptRoot "audit_review_phase8_optimistic_verification.js") @Args
if ($LASTEXITCODE -ne 0) { throw "Phase-8 commitment-graph audit failed" }
