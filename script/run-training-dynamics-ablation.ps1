param(
    [int[]]$Seeds = (1..20),
    [string[]]$Topologies = @("centralized", "independent_local", "fedavg_federated", "median_federated"),
    [int]$Steps = 2700,
    [int]$Rounds = 200,
    [string]$RunId = "scenario5-v22-training-dynamics-ablation-01",
    [switch]$Resume,
    [switch]$Run
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$safeRunId = $RunId -replace '[^a-zA-Z0-9_.-]', '-'
$allowed = @("centralized", "independent_local", "fedavg_federated", "median_federated")
if (-not $safeRunId) { throw "RunId must contain at least one safe character" }
if (-not $Seeds.Count -or ($Seeds | Where-Object { $_ -lt 1 -or $_ -gt 20 })) {
    throw "Training-dynamics audit permits only training seeds 1--20"
}
if (-not $Topologies.Count -or ($Topologies | Where-Object { $_ -notin $allowed })) {
    throw "Topologies must be selected from: $($allowed -join ', ')"
}
if ($Steps -lt 900 -or $Steps % 900 -ne 0 -or $Rounds -lt 1 -or $Rounds -gt $Steps) {
    throw "Steps must be a positive multiple of 900 and Steps >= Rounds >= 1"
}

$runRoot = Join-Path $projectRoot "evidence\training-dynamics\$safeRunId"
function Get-RequiredFiles([string]$Topology, [int]$Seed) {
    $cellRunId = "$safeRunId-$Topology-seed$Seed"
    return @(
        "scenario5_frl_convergence_v22_seed$Seed.csv",
        "scenario5_worker_trace_v22_seed$Seed.csv",
        "scenario5_frl_checkpoints_v22_seed$Seed.json",
        "scenario5_summary_v22_seed$Seed.json",
        "scenario5_curriculum_v22_seed$Seed.json",
        "scenario5_decision_trace_v22_seed$Seed.csv",
        "scenario5_action_response_v22_seed$Seed.csv",
        "scenario5_regime_jsd_v22_seed$Seed.csv",
        "$cellRunId`_manifest.json", "$cellRunId.stdout.log", "$cellRunId.stderr.log"
    )
}

$pending = @(); $partial = @(); $completed = @()
foreach ($topology in $Topologies) {
    $topologyDir = Join-Path $runRoot $topology
    foreach ($seed in $Seeds) {
        $required = Get-RequiredFiles $topology $seed
        $present = @($required | Where-Object { Test-Path -LiteralPath (Join-Path $topologyDir $_) })
        $key = "$topology/seed$seed"
        if ($present.Count -eq $required.Count) { $completed += $key }
        elseif ($present.Count) { $partial += $key }
        else { $pending += [pscustomobject]@{ Topology = $topology; Seed = $seed; Directory = $topologyDir } }
    }
}
if ($partial.Count) { throw "Found partial cells: $($partial -join ', '). Archive them before rerunning." }
if ($completed.Count -and -not $Resume) {
    throw "Refusing to overwrite completed cells: $($completed -join ', '). Use -Resume or a fresh RunId."
}

Write-Host "CHARON V2.2 training-dynamics ablation plan"
Write-Host "  Run ID:       $safeRunId"
Write-Host "  Seeds:        $($Seeds -join ',')"
Write-Host "  Topologies:   $($Topologies -join ',')"
Write-Host "  Pending:      $($pending.Count) / $($Seeds.Count * $Topologies.Count) cells"
Write-Host "  Workload:     common curriculum/RNG, $Steps observations per client, $Rounds trace intervals"
Write-Host "  Auxiliary:    sensitivity and adversarial replay disabled"
Write-Host "  Governance:   training seeds 1-20 only; validation 61-80 and final 41-60 untouched"
Write-Host "  Output:       $runRoot"
Write-Host "  Full stack:   not required"
if (-not $Run) { Write-Host "Preflight passed. No training was run (add -Run)."; return }
if (-not $pending.Count) { Write-Host "All requested cells are complete. Nothing to run."; return }

Push-Location $projectRoot
try {
    foreach ($cell in $pending) {
        New-Item -ItemType Directory -Force -Path $cell.Directory | Out-Null
        $cellRunId = "$safeRunId-$($cell.Topology)-seed$($cell.Seed)"
        $stdoutLog = Join-Path $cell.Directory "$cellRunId.stdout.log"
        $stderrLog = Join-Path $cell.Directory "$cellRunId.stderr.log"
        Write-Host "=== topology=$($cell.Topology) seed=$($cell.Seed) ==="
        $arguments = @("script/scenario5_convergence_sensitivity.js", "--protocol-v2-2", "--skip-auxiliary",
            "--training-topology", $cell.Topology, "--byzantine-workers", 0,
            "--seed", $cell.Seed, "--steps", $Steps, "--rounds", $Rounds,
            "--configs", "reference", "--output-dir", $cell.Directory, "--run-id", $cellRunId)
        $logged = @("script/run-command-with-logs.js", "--stdout-log", $stdoutLog,
            "--stderr-log", $stderrLog, "--", "node") + $arguments
        & node @logged
        if ($LASTEXITCODE -ne 0) { throw "Training-dynamics cell failed: $cellRunId" }
    }
} finally { Pop-Location }
Write-Host "Training-dynamics ablation complete: $runRoot"
