param(
    [int[]]$Seeds = (1..20),
    [int]$Steps = 2700,
    [int]$Rounds = 200,
    [string]$RunId = "scenario5-v2-training-development-01",
    [string]$OutputDir = "",
    [switch]$Resume,
    [switch]$Run
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$safeRunId = $RunId -replace '[^a-zA-Z0-9_.-]', '-'
if (-not $safeRunId) { throw "RunId must contain at least one safe character" }
if ($Seeds.Count -eq 0) { throw "At least one training seed is required" }
if ($Seeds | Where-Object { $_ -lt 1 -or $_ -gt 20 }) {
    throw "Protocol V2 Scenario 5 training permits only seeds 1--20"
}
if ($Steps -lt 1 -or $Rounds -lt 1 -or $Rounds -gt $Steps) {
    throw "Require Steps >= Rounds >= 1"
}

$runRoot = if ($OutputDir) {
    [System.IO.Path]::GetFullPath((Join-Path $projectRoot $OutputDir))
} else {
    Join-Path $projectRoot "evidence\scenario5-v2\$safeRunId"
}

function Get-SeedFiles([int]$Seed) {
    $cellRunId = "$safeRunId-seed$Seed"
    return @(
        "scenario5_dqn_sensitivity_v2_seed$Seed.csv",
        "scenario5_aggregation_robustness_v2_seed$Seed.csv",
        "scenario5_frl_convergence_v2_seed$Seed.csv",
        "scenario5_worker_trace_v2_seed$Seed.csv",
        "scenario5_tensor_robustness_v2_seed$Seed.csv",
        "scenario5_frl_checkpoints_v2_seed$Seed.json",
        "scenario5_summary_v2_seed$Seed.json",
        "$cellRunId`_manifest.json",
        "$cellRunId.stdout.log",
        "$cellRunId.stderr.log"
    )
}

$completed = @()
$partial = @()
foreach ($seed in $Seeds) {
    $required = Get-SeedFiles $seed
    $present = @($required | Where-Object { Test-Path -LiteralPath (Join-Path $runRoot $_) })
    if ($present.Count -eq $required.Count) { $completed += $seed }
    elseif ($present.Count -gt 0) { $partial += $seed }
}

if ($partial.Count -gt 0) {
    throw "Found partial Scenario 5 V2 seed(s): $($partial -join ','). Move their matching files to archive before resuming; partial CSVs are never appended."
}
if ($completed.Count -gt 0 -and -not $Resume) {
    throw "Refusing to overwrite completed seed(s): $($completed -join ','). Use -Resume to skip them or choose a fresh RunId."
}
$pending = if ($Resume) { @($Seeds | Where-Object { $_ -notin $completed }) } else { @($Seeds) }

Write-Host "Scenario 5 Protocol V2 training plan"
Write-Host "  Run ID:       $safeRunId"
Write-Host "  Seeds:        $($Seeds -join ',')"
Write-Host "  Pending:      $($pending -join ',')"
Write-Host "  Workload:     $Steps observations/client, $Rounds federation rounds, 30 DQN clients"
Write-Host "  Controller:   10-request decision cadence, 1-request activation delay"
Write-Host "  Output:       $runRoot"
Write-Host "  Full stack:   not required (controlled synchronous simulation)"
if (-not $Run) {
    Write-Host "Preflight passed. No training was run (add -Run)."
    return
}
if ($pending.Count -eq 0) {
    Write-Host "All requested seeds are complete. Nothing to run."
    return
}

New-Item -ItemType Directory -Force -Path $runRoot | Out-Null
Push-Location $projectRoot
try {
    foreach ($seed in $pending) {
        $cellRunId = "$safeRunId-seed$Seed"
        $stdoutLog = Join-Path $runRoot "$cellRunId.stdout.log"
        $stderrLog = Join-Path $runRoot "$cellRunId.stderr.log"
        Write-Host "=== Scenario 5 V2 training seed=$seed ==="
        $arguments = @(
            "script/scenario5_convergence_sensitivity.js",
            "--protocol-v2",
            "--seed", $seed,
            "--steps", $Steps,
            "--rounds", $Rounds,
            "--output-dir", $runRoot,
            "--run-id", $cellRunId
        )
        $loggedArguments = @(
            "script/run-command-with-logs.js",
            "--stdout-log", $stdoutLog,
            "--stderr-log", $stderrLog,
            "--",
            "node"
        ) + $arguments
        & node @loggedArguments
        $nodeExitCode = $LASTEXITCODE
        if ($nodeExitCode -ne 0) {
            throw "Scenario 5 V2 failed for seed $seed"
        }
    }
} finally {
    Pop-Location
}

Write-Host "Scenario 5 V2 training complete: $runRoot"
