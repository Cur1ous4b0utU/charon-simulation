param(
    [ValidateSet("All", "Local", "Aggregation", "Evaluation")]
    [string]$Stage = "All",
    [switch]$Run,
    [switch]$Resume,
    [ValidateRange(1, 2)]
    [int]$Parallelism = 2
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $projectRoot "configs\review-phase5-noniid-sensitivity-v1.json"
$config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
$logRoot = Join-Path $projectRoot ".run\review-phase5-noniid-sensitivity"
$lockFile = Join-Path $logRoot "runner.lock"
New-Item -ItemType Directory -Force -Path $logRoot | Out-Null

function Test-ExpectedArtifact {
    param([string]$Severity, [int]$Seed, [string]$RequestedStage)
    $runId = "$($config.output.seedRunIdPrefix)-$Severity-seed-$Seed"
    $runDir = Join-Path $projectRoot "evidence\$($config.output.folder)\$runId"
    switch ($RequestedStage) {
        "Local" { $path = Join-Path $runDir "local-tensors.json"; $decision = $null }
        "Aggregation" { $path = Join-Path $runDir "aggregate-index.json"; $decision = $null }
        default {
            $path = Join-Path $runDir "complete.json"
            $decision = "PHASE5_NONIID_SEVERITY_SEED_COMPLETE_AWAIT_ANALYSIS"
        }
    }
    if (-not (Test-Path -LiteralPath $path)) { return $false }
    try {
        $artifact = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
        if ($artifact.complete -ne $true -or [int]$artifact.diagnosticSeed -ne $Seed) { return $false }
        if ($null -ne $decision -and ($artifact.decision -ne $decision `
            -or $artifact.nonIidSeverity -ne $Severity)) { return $false }
        return $true
    } catch { return $false }
}

if (-not $Run) {
    Write-Host "CHARON Phase-5 low/high Non-IID sensitivity preflight"
    Write-Host "  Executed:    $($config.executedRegimes -join ',') (current evidence is reused)"
    Write-Host "  Seeds:       $($config.diagnosticSeeds -join ',')"
    Write-Host "  Parallelism: $Parallelism"
    Write-Host "  Stage:       $Stage"
    Write-Host "Preflight passed. No computation was run (add -Run)."
    exit 0
}

$lock = $null; $writer = $null; $active = @()
try {
    try { $lock = [System.IO.File]::Open($lockFile, 'CreateNew', 'Write', 'None') }
    catch { throw "Another Phase-5 Non-IID runner is active, or a stale lock exists at $lockFile" }
    $writer = New-Object System.IO.StreamWriter($lock)
    $writer.WriteLine("PID=$PID started=$([DateTime]::UtcNow.ToString('o'))")
    $writer.Flush()

    $pending = New-Object System.Collections.Generic.Queue[object]
    foreach ($severity in $config.executedRegimes) {
        foreach ($seed in $config.diagnosticSeeds) {
            $runId = "$($config.output.seedRunIdPrefix)-$severity-seed-$seed"
            $seedDir = Join-Path $projectRoot "evidence\$($config.output.folder)\$runId"
            if (Test-ExpectedArtifact -Severity $severity -Seed $seed -RequestedStage $Stage) {
                Write-Host "$severity seed $seed already complete for stage $Stage; skipping"
                continue
            }
            if ((Test-Path -LiteralPath $seedDir) -and -not $Resume) {
                throw "$severity seed $seed has an incomplete checkpoint; rerun with -Resume"
            }
            $pending.Enqueue([pscustomobject]@{ Severity=[string]$severity; Seed=[int]$seed })
        }
    }
    Write-Host "CHARON Phase-5 Non-IID sensitivity parallel runner"
    Write-Host "  Parallelism: $Parallelism"
    Write-Host "  Pending:     $($pending.Count) severity-seed run(s)"
    Write-Host "  Logs:        $logRoot"

    while ($pending.Count -gt 0 -or $active.Count -gt 0) {
        while ($pending.Count -gt 0 -and $active.Count -lt $Parallelism) {
            $item = $pending.Dequeue(); $severity = $item.Severity; $seed = $item.Seed
            $runId = "$($config.output.seedRunIdPrefix)-$severity-seed-$seed"
            $stdout = Join-Path $logRoot "$severity-seed-$seed.stdout.log"
            $stderr = Join-Path $logRoot "$severity-seed-$seed.stderr.log"
            $arguments = @('script/audit_review_phase5_robust_aggregation.js',
                '--config', 'configs/review-phase5-robust-aggregation-v1.json',
                '--noniid-followup', '--noniid-config', 'configs/review-phase5-noniid-sensitivity-v1.json',
                '--severity', $severity, '--stage', $Stage.ToLowerInvariant(), '--run',
                '--diagnostic-seed', [string]$seed, '--run-id', $runId)
            $seedDir = Join-Path $projectRoot "evidence\$($config.output.folder)\$runId"
            if ($Resume -and (Test-Path -LiteralPath $seedDir)) { $arguments += '--resume' }
            $process = Start-Process -FilePath 'node' -ArgumentList $arguments -WorkingDirectory $projectRoot `
                -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
            $active += [pscustomobject]@{ Severity=$severity; Seed=$seed; Process=$process;
                Stdout=$stdout; Stderr=$stderr }
            Write-Host "Started $severity seed $seed (PID $($process.Id))"
        }
        if ($active.Count -eq 0) { continue }
        Start-Sleep -Seconds 2
        $remaining = @()
        foreach ($job in $active) {
            if (-not $job.Process.HasExited) { $remaining += $job; continue }
            $job.Process.WaitForExit(); $job.Process.Refresh()
            $exitCode = $job.Process.ExitCode
            $artifactComplete = Test-ExpectedArtifact -Severity $job.Severity -Seed $job.Seed -RequestedStage $Stage
            if ($null -eq $exitCode -and $artifactComplete) {
                Write-Host "$($job.Severity) seed $($job.Seed) complete (checkpoint verified; Windows exit code unavailable)"
                continue
            }
            if ($null -eq $exitCode -or $exitCode -ne 0 -or -not $artifactComplete) {
                $tail = if (Test-Path -LiteralPath $job.Stderr) { Get-Content -LiteralPath $job.Stderr -Tail 30 } else { @() }
                $displayExit = if ($null -eq $exitCode) { "unavailable" } else { [string]$exitCode }
                throw "$($job.Severity) seed $($job.Seed) failed with exit $displayExit; expected artifact complete=$artifactComplete`n$($tail -join [Environment]::NewLine)"
            }
            Write-Host "$($job.Severity) seed $($job.Seed) complete"
        }
        $active = $remaining
    }

    if ($Stage -eq 'All' -or $Stage -eq 'Evaluation') {
        $analysisArgs = @('script/analyze_review_phase5_noniid_sensitivity.js', '--run',
            '--run-id', $config.output.summaryRunId)
        $analysisDir = Join-Path $projectRoot "evidence\$($config.output.folder)\$($config.output.summaryRunId)"
        if ($Resume -and (Test-Path -LiteralPath $analysisDir)) { $analysisArgs += '--resume' }
        Push-Location $projectRoot
        try { & node @analysisArgs; if ($LASTEXITCODE -ne 0) { throw "Phase-5 Non-IID analysis failed" } }
        finally { Pop-Location }
    }
} finally {
    foreach ($job in $active) {
        if ($null -ne $job.Process -and -not $job.Process.HasExited) {
            Stop-Process -Id $job.Process.Id -Force -ErrorAction SilentlyContinue
        }
    }
    if ($null -ne $writer) { $writer.Dispose() } elseif ($null -ne $lock) { $lock.Dispose() }
    if (Test-Path -LiteralPath $lockFile) { Remove-Item -LiteralPath $lockFile -Force }
}
