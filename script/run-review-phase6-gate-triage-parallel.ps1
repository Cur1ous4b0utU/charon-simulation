param(
    [switch]$Run,
    [switch]$Resume,
    [ValidateRange(1, 2)]
    [int]$Parallelism = 2
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $projectRoot "configs\review-phase6-gate-triage-v1.json"
$config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
$logRoot = Join-Path $projectRoot ".run\review-phase6-gate-triage"
$lockFile = Join-Path $logRoot "runner.lock"
New-Item -ItemType Directory -Force -Path $logRoot | Out-Null

function Test-ActorComplete {
    param([int]$ActorSeed)
    $runId = "$($config.output.actorRunIdPrefix)-$ActorSeed"
    $file = Join-Path $projectRoot "evidence\$($config.output.folder)\$runId\complete.json"
    if (-not (Test-Path -LiteralPath $file)) { return $false }
    try {
        $record = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
        return $record.complete -eq $true -and [int]$record.actorSeed -eq $ActorSeed `
            -and $record.decision -eq 'PHASE6_GATE_TRIAGE_ACTOR_COMPLETE_AWAIT_ANALYSIS'
    } catch { return $false }
}

if (-not $Run) {
    Write-Host "CHARON Phase-6 empirical gate-triage preflight"
    Write-Host "  Actors:      $((@($config.frozenActors | ForEach-Object { $_.seed })) -join ',')"
    Write-Host "  Eval seeds:  $($config.campaign.evaluationSeeds -join ',')"
    Write-Host "  Variants:    $((@($config.variants | ForEach-Object { $_.id })) -join ',')"
    Write-Host "  Parallelism: $Parallelism (isolated actor directory per process)"
    Write-Host "Preflight passed. No computation was run (add -Run)."
    exit 0
}

$lock = $null; $writer = $null; $active = @()
try {
    try { $lock = [System.IO.File]::Open($lockFile, 'CreateNew', 'Write', 'None') }
    catch { throw "Another Phase-6 runner is active, or a stale lock exists at $lockFile" }
    $writer = New-Object System.IO.StreamWriter($lock)
    $writer.WriteLine("PID=$PID started=$([DateTime]::UtcNow.ToString('o'))")
    $writer.Flush()

    $pending = New-Object System.Collections.Generic.Queue[int]
    foreach ($actor in $config.frozenActors) {
        $seed = [int]$actor.seed
        if (Test-ActorComplete -ActorSeed $seed) {
            Write-Host "Actor $seed already complete; skipping"
            continue
        }
        $runId = "$($config.output.actorRunIdPrefix)-$seed"
        $runDir = Join-Path $projectRoot "evidence\$($config.output.folder)\$runId"
        if ((Test-Path -LiteralPath $runDir) -and -not $Resume) {
            throw "Actor $seed has an incomplete checkpoint; rerun with -Resume"
        }
        $pending.Enqueue($seed)
    }

    Write-Host "CHARON Phase-6 gate-triage parallel runner"
    Write-Host "  Parallelism: $Parallelism"
    Write-Host "  Pending:     $($pending.Count) actor(s)"
    Write-Host "  Logs:        $logRoot"

    while ($pending.Count -gt 0 -or $active.Count -gt 0) {
        while ($pending.Count -gt 0 -and $active.Count -lt $Parallelism) {
            $seed = $pending.Dequeue(); $runId = "$($config.output.actorRunIdPrefix)-$seed"
            $stdout = Join-Path $logRoot "actor-$seed.stdout.log"
            $stderr = Join-Path $logRoot "actor-$seed.stderr.log"
            $arguments = @('script/evaluate_review_phase6_gate_triage.js', '--run',
                '--actor-seed', [string]$seed, '--run-id', $runId)
            $runDir = Join-Path $projectRoot "evidence\$($config.output.folder)\$runId"
            if ($Resume -and (Test-Path -LiteralPath $runDir)) { $arguments += '--resume' }
            $process = Start-Process -FilePath 'node' -ArgumentList $arguments -WorkingDirectory $projectRoot `
                -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
            $active += [pscustomobject]@{ Seed=$seed; Process=$process; Stdout=$stdout; Stderr=$stderr }
            Write-Host "Started actor $seed (PID $($process.Id))"
        }
        if ($active.Count -eq 0) { continue }
        Start-Sleep -Seconds 2
        $remaining = @()
        foreach ($job in $active) {
            if (-not $job.Process.HasExited) { $remaining += $job; continue }
            $job.Process.WaitForExit(); $job.Process.Refresh(); $exitCode = $job.Process.ExitCode
            $artifactComplete = Test-ActorComplete -ActorSeed $job.Seed
            if ($null -eq $exitCode -and $artifactComplete) {
                Write-Host "Actor $($job.Seed) complete (checkpoint verified; Windows exit code unavailable)"
                continue
            }
            if ($null -eq $exitCode -or $exitCode -ne 0 -or -not $artifactComplete) {
                $tail = if (Test-Path -LiteralPath $job.Stderr) { Get-Content -LiteralPath $job.Stderr -Tail 30 } else { @() }
                $displayExit = if ($null -eq $exitCode) { "unavailable" } else { [string]$exitCode }
                throw "Actor $($job.Seed) failed with exit $displayExit; complete=$artifactComplete`n$($tail -join [Environment]::NewLine)"
            }
            Write-Host "Actor $($job.Seed) complete"
        }
        $active = $remaining
    }

    $analysisArgs = @('script/analyze_review_phase6_gate_triage.js', '--run',
        '--run-id', $config.output.summaryRunId)
    $summaryDir = Join-Path $projectRoot "evidence\$($config.output.folder)\$($config.output.summaryRunId)"
    if ($Resume -and (Test-Path -LiteralPath $summaryDir)) { $analysisArgs += '--resume' }
    Push-Location $projectRoot
    try { & node @analysisArgs; if ($LASTEXITCODE -ne 0) { throw "Phase-6 gate-triage analysis failed" } }
    finally { Pop-Location }
} finally {
    foreach ($job in $active) {
        if ($null -ne $job.Process -and -not $job.Process.HasExited) {
            Stop-Process -Id $job.Process.Id -Force -ErrorAction SilentlyContinue
        }
    }
    if ($null -ne $writer) { $writer.Dispose() } elseif ($null -ne $lock) { $lock.Dispose() }
    if (Test-Path -LiteralPath $lockFile) { Remove-Item -LiteralPath $lockFile -Force }
}
