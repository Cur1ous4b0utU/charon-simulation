param(
    [ValidateSet("Training", "Evaluation", "All")]
    [string]$Stage = "All",
    [ValidateRange(1, 2)]
    [int]$Parallelism = 2,
    [int[]]$Seeds = @(861, 862, 863, 864, 865),
    [string]$TrainingRunId = "centered-five-geometric-feedback-development-training-canonical-01",
    [string]$EvaluationRunId = "centered-five-geometric-feedback-development-gate-canonical-01",
    [switch]$Run,
    [switch]$Resume,
    [switch]$Smoke
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$config = "configs/post-final-centered-five-geometric-feedback-development-multiseed-v1.json"
$canonicalSeeds = @(861, 862, 863, 864, 865)
$conditions = @("clean", "sign_flip", "model_replacement", "alie",
    "normalized", "low_norm_collusion", "min_max", "min_sum")
$effectiveSeeds = if ($Smoke -and -not $PSBoundParameters.ContainsKey("Seeds")) { @(861) } else { @($Seeds) }

$invalidSeeds = @($effectiveSeeds | Where-Object { $_ -notin $canonicalSeeds })
if ($invalidSeeds.Count -gt 0) {
    throw "Training seeds must be fresh development roles 861-865; invalid: $($invalidSeeds -join ',')"
}
if (@($effectiveSeeds | Sort-Object -Unique).Count -ne $effectiveSeeds.Count) {
    throw "Training seed list contains duplicates"
}
$seedDifferences = @(Compare-Object -ReferenceObject $effectiveSeeds -DifferenceObject $canonicalSeeds)
if (-not $Smoke -and ($effectiveSeeds.Count -ne $canonicalSeeds.Count -or $seedDifferences.Count -ne 0)) {
    throw "Canonical development execution requires exactly training seeds 861-865"
}
if ($Stage -in @("Evaluation", "All") -and $Smoke -and $effectiveSeeds.Count -ne 1) {
    throw "Development smoke evaluation uses exactly one training seed"
}

$node = (Get-Command node -ErrorAction Stop).Source
$baseOutput = Join-Path $projectRoot "evidence\post-final-centered-five-geometric-feedback-development-training\$TrainingRunId"
$logDir = Join-Path $projectRoot ".run\centered-five-geometric-feedback-development\$TrainingRunId"

function Invoke-Training {
    New-Item -ItemType Directory -Force -Path $logDir | Out-Null
    if (-not $Run) {
        foreach ($condition in $conditions) {
            $arguments = @(
                "script/train_v286_federated_sac.js", "--config", $config,
                "--federation-seeds", ($effectiveSeeds -join ","),
                "--poison-condition", $condition,
                "--run-id", $TrainingRunId
            )
            if ($Smoke) { $arguments += @("--smoke", "--workers", "6", "--rounds", "2", "--transactions", "400") }
            & $node @arguments
            if ($LASTEXITCODE -ne 0) { throw "Training preflight failed for $condition" }
        }
        Write-Host "Training preflight complete. No training was run (add -Run)."
        return
    }

    $arguments = @(
        "script/run_centered_five_geometric_feedback_development_parallel.js",
        "--config", $config,
        "--training-run-id", $TrainingRunId,
        "--seeds", ($effectiveSeeds -join ","),
        "--parallelism", "$Parallelism"
    )
    if ($Resume) { $arguments += "--resume" }
    if ($Smoke) { $arguments += "--smoke" }
    & $node @arguments
    if ($LASTEXITCODE -ne 0) { throw "Parallel development training failed with exit code $LASTEXITCODE" }
}

function Invoke-Evaluation {
    if (-not $Run) {
        Write-Host "Evaluation preflight is deferred until all frozen condition actors exist (add -Run after training)."
        return
    }
    $arguments = @(
        "script/evaluate_v291_feedback_byzantine.js",
        "--config", $config,
        "--run",
        "--training-dir", $baseOutput,
        "--run-id", $EvaluationRunId
    )
    if ($Resume) { $arguments += "--resume" }
    if ($Smoke) { $arguments += "--smoke" }
    & $node @arguments
    if ($LASTEXITCODE -ne 0) { throw "Development evaluation failed with exit code $LASTEXITCODE" }
}

Push-Location $projectRoot
try {
    if ($Stage -in @("Training", "All")) { Invoke-Training }
    if ($Stage -in @("Evaluation", "All")) { Invoke-Evaluation }
} finally {
    Pop-Location
}
