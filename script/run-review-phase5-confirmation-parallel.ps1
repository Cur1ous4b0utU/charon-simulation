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
$configPath = Join-Path $projectRoot "configs\review-phase5-robust-aggregation-confirmation-v1.json"
$config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
$logRoot = Join-Path $projectRoot ".run\review-phase5-confirmation"
$lockFile = Join-Path $logRoot "runner.lock"
New-Item -ItemType Directory -Force -Path $logRoot | Out-Null

if (-not $Run) {
    Write-Host "CHARON Phase-5 held-seed confirmation preflight"
    Write-Host "  Seeds:       $($config.confirmationSeeds -join ',')"
    Write-Host "  Parallelism: $Parallelism (isolated run directory per seed)"
    Write-Host "  Stage:       $Stage"
    Write-Host "Preflight passed. No computation was run (add -Run)."
    exit 0
}

$lock = $null
$writer = $null
$active = @()
try {
    try { $lock = [System.IO.File]::Open($lockFile, 'CreateNew', 'Write', 'None') }
    catch { throw "Another Phase-5 confirmation runner is active, or a stale lock exists at $lockFile" }
    $writer = New-Object System.IO.StreamWriter($lock)
    $writer.WriteLine("PID=$PID started=$([DateTime]::UtcNow.ToString('o'))")
    $writer.Flush()

    $pending = New-Object System.Collections.Generic.Queue[int]
    foreach ($seed in $config.confirmationSeeds) {
        $runId = "$($config.output.seedRunIdPrefix)-$seed"
        $completeFile = Join-Path $projectRoot "evidence\$($config.output.folder)\$runId\complete.json"
        if (Test-Path -LiteralPath $completeFile) {
            $complete = Get-Content -LiteralPath $completeFile -Raw | ConvertFrom-Json
            if ($complete.complete -eq $true -and $complete.diagnosticSeed -eq $seed `
                -and $complete.decision -eq 'PHASE5_HELD_SEED_COMPLETE_AWAIT_MULTI_SEED_ANALYSIS') {
                Write-Host "Seed $seed already complete; skipping"
                continue
            }
            throw "Invalid completion marker for seed $seed"
        }
        $seedDir = Join-Path $projectRoot "evidence\$($config.output.folder)\$runId"
        if ((Test-Path -LiteralPath $seedDir) -and -not $Resume) {
            throw "Seed $seed has an incomplete checkpoint; rerun with -Resume"
        }
        $pending.Enqueue([int]$seed)
    }
    Write-Host "CHARON Phase-5 held-seed confirmation parallel runner"
    Write-Host "  Parallelism: $Parallelism"
    Write-Host "  Pending:     $($pending.Count) seed(s)"
    Write-Host "  Logs:        $logRoot"

    while ($pending.Count -gt 0 -or $active.Count -gt 0) {
        while ($pending.Count -gt 0 -and $active.Count -lt $Parallelism) {
            $seed = $pending.Dequeue(); $runId = "$($config.output.seedRunIdPrefix)-$seed"
            $stdout = Join-Path $logRoot "seed-$seed.stdout.log"
            $stderr = Join-Path $logRoot "seed-$seed.stderr.log"
            $arguments = @('script/audit_review_phase5_robust_aggregation.js',
                '--config', 'configs/review-phase5-robust-aggregation-v1.json',
                '--confirmation', '--confirmation-config',
                'configs/review-phase5-robust-aggregation-confirmation-v1.json',
                '--stage', $Stage.ToLowerInvariant(), '--run',
                '--diagnostic-seed', [string]$seed, '--run-id', $runId)
            $seedDir = Join-Path $projectRoot "evidence\$($config.output.folder)\$runId"
            if ($Resume -and (Test-Path -LiteralPath $seedDir)) { $arguments += '--resume' }
            $process = Start-Process -FilePath 'node' -ArgumentList $arguments -WorkingDirectory $projectRoot `
                -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
            $active += [pscustomobject]@{ Seed=$seed; Process=$process; Stdout=$stdout; Stderr=$stderr }
            Write-Host "Started seed $seed (PID $($process.Id))"
        }
        if ($active.Count -eq 0) { continue }
        Start-Sleep -Seconds 2
        $remaining = @()
        foreach ($job in $active) {
            if (-not $job.Process.HasExited) { $remaining += $job; continue }
            $job.Process.WaitForExit(); $job.Process.Refresh()
            if ($job.Process.ExitCode -ne 0) {
                $tail = if (Test-Path $job.Stderr) { Get-Content $job.Stderr -Tail 30 } else { @() }
                throw "Seed $($job.Seed) failed with exit $($job.Process.ExitCode)`n$($tail -join [Environment]::NewLine)"
            }
            Write-Host "Seed $($job.Seed) complete"
        }
        $active = $remaining
    }

    if ($Stage -eq 'All' -or $Stage -eq 'Evaluation') {
        $analysisArgs = @('script/analyze_review_phase5_confirmation.js', '--run',
            '--run-id', $config.output.summaryRunId)
        $analysisDir = Join-Path $projectRoot "evidence\$($config.output.folder)\$($config.output.summaryRunId)"
        if ($Resume -and (Test-Path -LiteralPath $analysisDir)) { $analysisArgs += '--resume' }
        Push-Location $projectRoot
        try { & node @analysisArgs; if ($LASTEXITCODE -ne 0) { throw "Phase-5 confirmation analysis failed" } }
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
