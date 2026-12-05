param(
    [string]$TrainingRunId = "scenario5-v22-training-dynamics-ablation-01",
    [string]$EvaluationRunId = "scenario1-v22-training-dynamics-development-01",
    [string[]]$Topologies = @("centralized", "independent_local", "fedavg_federated", "median_federated"),
    [int[]]$TrainingSeeds = (1..20),
    [int[]]$EvaluationSeeds = (21..40),
    [int]$Transactions = 1000,
    [int]$LocalWorkerStride = 1,
    [switch]$Resume,
    [switch]$Run
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$allowed = @("centralized", "independent_local", "fedavg_federated", "median_federated")
if ($Topologies | Where-Object { $_ -notin $allowed }) { throw "Unknown topology" }
if ($TrainingSeeds | Where-Object { $_ -lt 1 -or $_ -gt 20 }) { throw "Training seeds must be within 1--20" }
if ($EvaluationSeeds | Where-Object { $_ -lt 21 -or $_ -gt 40 }) { throw "This diagnostic permits only evaluation seeds 21--40" }
if ($LocalWorkerStride -lt 1) { throw "LocalWorkerStride must be positive" }
$sourceRoot = Join-Path $projectRoot "evidence\training-dynamics\$TrainingRunId"
$bundleRoot = Join-Path $projectRoot "evidence\training-dynamics-bundles\$TrainingRunId"
$evaluationRoot = Join-Path $projectRoot "evidence\training-dynamics-evaluation\$EvaluationRunId"

Write-Host "CHARON V2.2 training-dynamics frozen evaluation plan"
Write-Host "  Training:     $sourceRoot"
Write-Host "  Topologies:   $($Topologies -join ',')"
Write-Host "  Train seeds:  $($TrainingSeeds -join ',')"
Write-Host "  Eval seeds:   $($EvaluationSeeds -join ',')"
Write-Host "  Workload:     $Transactions requests x 7 cells"
Write-Host "  Local sample: every $LocalWorkerStride worker(s); workers remain nested within training seed"
Write-Host "  Storage:      summary-only; no request-level raw CSV"
Write-Host "  Governance:   development seeds only; validation 61-80 and final 41-60 untouched"
if (-not $Run) { Write-Host "Preflight passed. No export or evaluation was run (add -Run)."; return }

Push-Location $projectRoot
try {
    foreach ($topology in $Topologies) {
        $bundleDir = Join-Path $bundleRoot $topology
        $bundleFile = Join-Path $bundleDir "frozen-frl-models.json"
        if (-not (Test-Path -LiteralPath $bundleFile)) {
            & node script/export_training_dynamics_models.js --run --topology $topology `
                --training-seeds ($TrainingSeeds -join ',') --source-root $sourceRoot `
                --run-id $TrainingRunId --local-worker-stride $LocalWorkerStride --output-dir $bundleDir
            if ($LASTEXITCODE -ne 0) { throw "Export failed for $topology" }
        }
        $outputDir = Join-Path $evaluationRoot $topology
        $arguments = @("script/evaluate_scenario1_v2.js", "--protocol-v2-2", "--summary-only", "--run",
            "--role", "development", "--model-bundle", $bundleFile,
            "--evaluation-seeds", ($EvaluationSeeds -join ','), "--transactions", $Transactions,
            "--cells", "nominal,latency,capacity,reliability,cost,eligibility,security",
            "--policies", "charon,constrained_oracle,acheron", "--run-id", "$EvaluationRunId-$topology",
            "--output-dir", $outputDir)
        if ($Resume) { $arguments += "--resume" }
        & node @arguments
        if ($LASTEXITCODE -ne 0) { throw "Evaluation failed for $topology" }
    }
} finally { Pop-Location }
Write-Host "Training-dynamics evaluations complete: $evaluationRoot"
