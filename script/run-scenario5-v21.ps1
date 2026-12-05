param(
    [int[]]$Seeds = (1..20),
    [int]$Steps = 2700,
    [int]$Rounds = 200,
    [string]$RunId = "scenario5-v21-training-reevaluation-01",
    [string]$OutputDir = "",
    [switch]$Resume,
    [switch]$Run
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$safeRunId = $RunId -replace '[^a-zA-Z0-9_.-]', '-'
if (-not $safeRunId) { throw "RunId must contain at least one safe character" }
if ($Seeds.Count -eq 0) { throw "At least one training seed is required" }
if ($Seeds | Where-Object { $_ -lt 1 -or $_ -gt 20 }) { throw "Protocol V2.1 training permits only seeds 1--20" }
if ($Steps -lt 900 -or $Steps % 900 -ne 0 -or $Rounds -lt 1 -or $Rounds -gt $Steps) {
    throw "Protocol V2.1 requires Steps to be a positive multiple of 900 and Steps >= Rounds >= 1"
}

$runRoot = if ($OutputDir) { [System.IO.Path]::GetFullPath((Join-Path $projectRoot $OutputDir)) }
    else { Join-Path $projectRoot "evidence\scenario5-v21\$safeRunId" }

function Get-SeedFiles([int]$Seed) {
    $cellRunId = "$safeRunId-seed$Seed"
    return @(
        "scenario5_dqn_sensitivity_v21_seed$Seed.csv",
        "scenario5_aggregation_robustness_v21_seed$Seed.csv",
        "scenario5_frl_convergence_v21_seed$Seed.csv",
        "scenario5_worker_trace_v21_seed$Seed.csv",
        "scenario5_tensor_robustness_v21_seed$Seed.csv",
        "scenario5_frl_checkpoints_v21_seed$Seed.json",
        "scenario5_summary_v21_seed$Seed.json",
        "scenario5_curriculum_v21_seed$Seed.json",
        "scenario5_decision_trace_v21_seed$Seed.csv",
        "scenario5_action_response_v21_seed$Seed.csv",
        "scenario5_regime_jsd_v21_seed$Seed.csv",
        "$cellRunId`_manifest.json", "$cellRunId.stdout.log", "$cellRunId.stderr.log"
    )
}

$completed = @(); $partial = @()
foreach ($seed in $Seeds) {
    $required = Get-SeedFiles $seed
    $present = @($required | Where-Object { Test-Path -LiteralPath (Join-Path $runRoot $_) })
    if ($present.Count -eq $required.Count) { $completed += $seed }
    elseif ($present.Count -gt 0) { $partial += $seed }
}
if ($partial.Count) { throw "Found partial Scenario 5 V2.1 seed(s): $($partial -join ','). Archive their files before rerunning; outputs are never appended." }
if ($completed.Count -and -not $Resume) { throw "Refusing to overwrite completed V2.1 seed(s): $($completed -join ','). Use -Resume or a fresh RunId." }
$pending = if ($Resume) { @($Seeds | Where-Object { $_ -notin $completed }) } else { @($Seeds) }

Write-Host "Scenario 5 Protocol V2.1 curriculum-training plan"
Write-Host "  Run ID:       $safeRunId"
Write-Host "  Seeds:        $($Seeds -join ',')"
Write-Host "  Pending:      $($pending -join ',')"
Write-Host "  Workload:     $Steps observations/client, $Rounds rounds, 30 DQN clients"
Write-Host "  Curriculum:   $($Steps / 900) block(s); all six independent regimes + nominal recovery per block"
Write-Host "  State/model:  15D / 5,509 parameters (unchanged)"
Write-Host "  Output:       $runRoot"
Write-Host "  Final/load:   seeds 41-60 and load sweep remain locked"
Write-Host "  Full stack:   not required"
if (-not $Run) { Write-Host "Preflight passed. No training was run (add -Run)."; return }
if (-not $pending.Count) { Write-Host "All requested V2.1 seeds are complete. Nothing to run."; return }

New-Item -ItemType Directory -Force -Path $runRoot | Out-Null
Push-Location $projectRoot
try {
    foreach ($seed in $pending) {
        $cellRunId = "$safeRunId-seed$seed"
        $stdoutLog = Join-Path $runRoot "$cellRunId.stdout.log"
        $stderrLog = Join-Path $runRoot "$cellRunId.stderr.log"
        Write-Host "=== Scenario 5 V2.1 training seed=$seed ==="
        $arguments = @("script/scenario5_convergence_sensitivity.js", "--protocol-v2-1",
            "--seed", $seed, "--steps", $Steps, "--rounds", $Rounds,
            "--output-dir", $runRoot, "--run-id", $cellRunId)
        $loggedArguments = @("script/run-command-with-logs.js", "--stdout-log", $stdoutLog,
            "--stderr-log", $stderrLog, "--", "node") + $arguments
        & node @loggedArguments
        if ($LASTEXITCODE -ne 0) { throw "Scenario 5 V2.1 failed for seed $seed" }
    }
} finally { Pop-Location }
Write-Host "Scenario 5 V2.1 training complete: $runRoot"
