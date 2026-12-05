param(
    [ValidateSet("ablation", "fault-scale", "full", "custom")]
    [string]$Suite = "full",
    [int[]]$Seeds = (1..20),
    [int]$Steps = 250,
    [int]$Rounds = 125,
    [int]$Workers = 30,
    [double]$ControllerAlpha = 0.15,
    [double]$FederationTau = 0.30,
    [double]$LocalActionAlpha = 0.10,
    [string]$RunId = "scenario6-self-healing-canonical-01",
    [ValidateSet("development", "finalTest")]
    [string]$Role = "development",
    [switch]$ProtocolV2,
    [ValidateSet("local-no-controller", "local-controller", "swarm-no-controller", "swarm-controller")]
    [string[]]$Arms = @("local-no-controller", "local-controller", "swarm-no-controller", "swarm-controller"),
    [int[]]$FaultCounts = @(1, 5, 9, 15),
    [switch]$Resume,
    [switch]$Run
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$safeRunId = $RunId -replace '[^a-zA-Z0-9_-]', '-'
if (-not $safeRunId) { throw "RunId must contain at least one safe character" }
if ($Seeds.Count -eq 0) { throw "At least one seed is required" }
if ($Seeds | Where-Object { $_ -lt 1 }) { throw "Seeds must be positive integers" }
if ($Steps -lt 1 -or $Rounds -lt 1 -or $Rounds -gt $Steps) { throw "Require Steps >= Rounds >= 1" }
if ($Workers -lt 3) { throw "Workers must be at least 3" }
if ($ControllerAlpha -le 0 -or $ControllerAlpha -gt 1) { throw "ControllerAlpha must be in (0, 1]" }
if ($FederationTau -le 0 -or $FederationTau -gt 1) { throw "FederationTau must be in (0, 1]" }
if ($LocalActionAlpha -le 0 -or $LocalActionAlpha -gt 1) { throw "LocalActionAlpha must be in (0, 1]" }

$cells = @()
switch ($Suite) {
    "ablation" {
        foreach ($arm in @("local-no-controller", "local-controller", "swarm-no-controller", "swarm-controller")) {
            $cells += [pscustomobject]@{ Arm = $arm; FaultCount = 1 }
        }
    }
    "fault-scale" {
        foreach ($faultCount in @(1, 5, 9, 15)) {
            foreach ($arm in @("swarm-no-controller", "swarm-controller")) {
                $cells += [pscustomobject]@{ Arm = $arm; FaultCount = $faultCount }
            }
        }
    }
    "full" {
        foreach ($arm in @("local-no-controller", "local-controller", "swarm-no-controller", "swarm-controller")) {
            $cells += [pscustomobject]@{ Arm = $arm; FaultCount = 1 }
        }
        foreach ($faultCount in @(5, 9, 15)) {
            foreach ($arm in @("swarm-no-controller", "swarm-controller")) {
                $cells += [pscustomobject]@{ Arm = $arm; FaultCount = $faultCount }
            }
        }
    }
    "custom" {
        foreach ($arm in $Arms) {
            foreach ($faultCount in $FaultCounts) {
                $cells += [pscustomobject]@{ Arm = $arm; FaultCount = $faultCount }
            }
        }
    }
}

foreach ($cell in $cells) {
    if ($cell.FaultCount -ge $Workers) { throw "Fault count $($cell.FaultCount) must leave at least one healthy worker when Workers=$Workers" }
}

$runRoot = Join-Path $projectRoot "evidence\scenario6-ablation\$safeRunId"
$targets = foreach ($cell in $cells) {
    foreach ($seed in $Seeds) {
        $armDir = Join-Path $runRoot ("fault-{0:D2}\{1}\seed-{2:D3}" -f $cell.FaultCount, $cell.Arm, $seed)
        [pscustomobject]@{ Arm = $cell.Arm; FaultCount = $cell.FaultCount; Seed = $seed; OutputDir = $armDir }
    }
}

$completed = @()
$partial = @()
foreach ($target in $targets) {
    if (-not (Test-Path -LiteralPath $target.OutputDir)) { continue }
    $cellRunId = "$safeRunId-$($target.Arm)-fault$($target.FaultCount)-seed$($target.Seed)"
    $versionTag = if ($ProtocolV2) { "_v2" } else { "" }
    $stem = "scenario6_ablation_$($target.Arm)_fault$($target.FaultCount)_seed$($target.Seed)$versionTag"
    $required = @(
        "$stem`_steps.csv",
        "$stem`_workers.csv",
        "$stem`_summary.json",
        "$cellRunId`_manifest.json"
    )
    $present = @($required | Where-Object { Test-Path -LiteralPath (Join-Path $target.OutputDir $_) })
    $nonEmpty = @(Get-ChildItem -LiteralPath $target.OutputDir -Force -ErrorAction SilentlyContinue).Count -gt 0
    if ($present.Count -eq $required.Count) { $completed += $target }
    elseif ($nonEmpty) { $partial += $target }
}
if ($partial.Count -gt 0) {
    $sample = ($partial | Select-Object -First 5 | ForEach-Object OutputDir) -join [Environment]::NewLine
    throw "Found $($partial.Count) partial cell(s). They are never appended automatically; archive or move these directories, then rerun with -Resume. First targets:`n$sample"
}
if ($completed.Count -gt 0 -and -not $Resume) {
    $sample = ($completed | Select-Object -First 5 | ForEach-Object OutputDir) -join [Environment]::NewLine
    throw "Refusing to overwrite $($completed.Count) completed Scenario 6 cell(s). Use -Resume to skip completed cells or choose a fresh RunId. First targets:`n$sample"
}
if ($Resume -and $completed.Count -gt 0) {
    $completeKeys = @{}; foreach ($item in $completed) { $completeKeys[$item.OutputDir] = $true }
    $targets = @($targets | Where-Object { -not $completeKeys.ContainsKey($_.OutputDir) })
}

Write-Host "Scenario 6 self-healing experiment plan"
Write-Host "  Suite:       $Suite"
Write-Host "  Run ID:      $safeRunId"
Write-Host "  Seeds:       $($Seeds -join ',')"
Write-Host "  Cells/seed:  $($cells.Count)"
Write-Host "  Protocol:    $(if ($ProtocolV2) { "V2 ($Role seeds)" } else { "V1" })"
Write-Host "  Total runs:  $($targets.Count)"
if ($Resume) { Write-Host "  Resumed:     skipped $($completed.Count) completed run(s)" }
Write-Host "  Workload:    $Steps steps, $Rounds federation opportunities, $Workers DQN clients"
Write-Host "  Output root: $runRoot"
Write-Host "  Full stack:  not required (controlled synchronous simulation)"
if (-not $Run) {
    Write-Host "Preflight passed. No experiment was run (add -Run)."
    return
}
if ($targets.Count -eq 0) {
    Write-Host "All requested cells are already complete. Nothing to run."
    return
}

Push-Location $projectRoot
try {
    foreach ($target in $targets) {
        New-Item -ItemType Directory -Force -Path $target.OutputDir | Out-Null
        $cellRunId = "$safeRunId-$($target.Arm)-fault$($target.FaultCount)-seed$($target.Seed)"
        $controller = if ($target.Arm.EndsWith("-controller") -and -not $target.Arm.EndsWith("no-controller")) { $ControllerAlpha } else { 0 }
        Write-Host "=== arm=$($target.Arm) fault=$($target.FaultCount)/$Workers seed=$($target.Seed) ==="
        $arguments = @(
            "script/scenario6_self_healing_ablation.js",
            "--run",
            "--arm", $target.Arm,
            "--seed", $target.Seed,
            "--steps", $Steps,
            "--rounds", $Rounds,
            "--workers", $Workers,
            "--fault-count", $target.FaultCount,
            "--controller-alpha", $controller,
            "--federation-tau", $FederationTau,
            "--local-action-alpha", $LocalActionAlpha,
            "--output-dir", $target.OutputDir,
            "--run-id", $cellRunId
        )
        if ($ProtocolV2) { $arguments += @("--protocol-v2", "--role", $Role) }
        & node @arguments
        if ($LASTEXITCODE -ne 0) { throw "Scenario 6 ablation failed for arm=$($target.Arm), fault=$($target.FaultCount), seed=$($target.Seed)" }
    }
} finally {
    Pop-Location
}

Write-Host "Scenario 6 suite complete: $runRoot"
