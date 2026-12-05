param(
    [switch]$Run,
    [switch]$Pilot,
    [switch]$Resume
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$runName = if ($Pilot) { "v295-component-ablation-pilot-01" }
    else { "v295-component-ablation-training-canonical-01" }
$trainingRoot = Join-Path $root "evidence\component-ablation\$runName"
$evaluationRunId = if ($Pilot) { "v295-component-ablation-pilot-01" }
    else { "v295-component-ablation-evaluation-canonical-01" }
$evaluationDir = Join-Path $root "evidence\component-ablation\$evaluationRunId"
$centralSeeds = if ($Pilot) { "241" } else { "241,242,243,244,245" }
$federationSeeds = if ($Pilot) { "351" } else { "351,352,353,354,355" }
$evaluationSeeds = if ($Pilot) { "421" } else { "421--440" }

function Invoke-NodeStep {
    param([string]$Label, [string[]]$Arguments)
    Write-Host "=== $Label ==="
    & node @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Label exited with code $LASTEXITCODE" }
}

$common = @()
if ($Pilot) { $common += "--smoke" }
if ($Run) { $common += "--run" }
if ($Resume) { $common += "--resume" }

Write-Host "CHARON V2.9.5 component-ablation plan"
Write-Host "  Mode:              $(if ($Pilot) { 'pilot/schema check' } else { 'full explanatory study' })"
Write-Host "  Central seeds:     $centralSeeds"
Write-Host "  Federation seeds:  $federationSeeds"
Write-Host "  Evaluation seeds:  $evaluationSeeds"
Write-Host "  Training output:   $trainingRoot"
Write-Host "  Evaluation output: $evaluationDir"
Write-Host "  Full stack:        not required"
Write-Host "  Governance:        final seeds 41--60 and validation seeds 61--80 are blocked"

$centralDir = Join-Path $trainingRoot "central_no_dagger"
Invoke-NodeStep "A1 centralized BC+SAC initializer without DAgger" (@(
    "script/train_v28_cumulative_sac.js",
    "--config", "configs/protocol-v2.9.5-ablation-no-dagger-centralized.json",
    "--algorithm-seeds", $centralSeeds,
    "--output-dir", $centralDir
) + $common)

$variantPlans = @(
    @{ Id="a1_no_dagger"; Config="configs/protocol-v2.9.5-ablation-a1-no-dagger.json"; Conditions=@("clean"); Central=$centralDir },
    @{ Id="a2_no_shared_coverage"; Config="configs/protocol-v2.9.5-ablation-a2-no-shared-coverage.json"; Conditions=@("clean","sign_flip","model_replacement","alie"); Central=$null },
    @{ Id="a3_fedavg"; Config="configs/protocol-v2.9.5-ablation-a3-fedavg.json"; Conditions=@("clean","sign_flip","model_replacement","alie"); Central=$null }
)

foreach ($variant in $variantPlans) {
    $variantDir = Join-Path $trainingRoot $variant.Id
    foreach ($condition in $variant.Conditions) {
        $args = @(
            "script/train_v286_federated_sac.js",
            "--config", $variant.Config,
            "--federation-seeds", $federationSeeds,
            "--poison-condition", $condition,
            "--output-dir", $variantDir
        )
        if ($variant.Central) { $args += @("--centralized-dir", $variant.Central) }
        Invoke-NodeStep "$($variant.Id) / $condition" ($args + $common)
    }
}

if (-not $Run) {
    Write-Host "Training preflights passed. Add -Run to execute. Evaluation preflight requires the resulting actors."
    exit 0
}

$evaluationArgs = @(
    "script/evaluate_v295_component_ablation.js",
    "--config", "configs/protocol-v2.9.5-component-ablation.json",
    "--ablation-training-dir", $trainingRoot,
    "--output-dir", $evaluationDir,
    "--run-id", $evaluationRunId,
    "--run"
)
if ($Pilot) { $evaluationArgs += "--pilot" }
if ($Resume) { $evaluationArgs += "--resume" }
Invoke-NodeStep "paired frozen component-ablation evaluation" $evaluationArgs

Write-Host "V2.9.5 component-ablation pipeline complete: $evaluationDir"
