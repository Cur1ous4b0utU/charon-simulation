param(
    [ValidateSet("All", "Grid", "Finalize")]
    [string]$Stage = "All",
    [switch]$Run,
    [switch]$Resume,
    [switch]$Smoke,
    [ValidateRange(1, 2)]
    [int]$Parallelism = 2,
    [string]$RunId = ""
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

# Managed Windows shells can expose both Path and PATH. Start-Process treats
# those case-insensitive names as duplicate dictionary keys.
$processPath = [Environment]::GetEnvironmentVariable("Path", "Process")
[Environment]::SetEnvironmentVariable("PATH", $null, "Process")
[Environment]::SetEnvironmentVariable("Path", $processPath, "Process")
$projectRoot = Split-Path -Parent $PSScriptRoot
$config = Join-Path $projectRoot "configs\review-phase2-static-baseline-fairness-v1.json"
$nodeScript = Join-Path $projectRoot "script\audit_review_phase2_static_fairness.js"
$configArgument = "configs/review-phase2-static-baseline-fairness-v1.json"
$nodeScriptArgument = "script/audit_review_phase2_static_fairness.js"
$resolvedRunId = if ($RunId) { $RunId } elseif ($Smoke) {
    "intrinsic-four-static-baseline-fairness-smoke-01"
} else {
    "intrinsic-four-static-baseline-fairness-development-01"
}
$folder = "review-phase2-static-fairness"
$outputDir = Join-Path $projectRoot "evidence\$folder\$resolvedRunId"
$logDir = Join-Path $projectRoot ".run\review-phase2-static\$resolvedRunId"
$shardCount = if ($Smoke) { 1 } else { 2 }

$preflightArgs = @($nodeScript, "--config", $config, "--run-id", $resolvedRunId)
if ($Smoke) { $preflightArgs += "--smoke" }
if (-not $Run) {
    & node @preflightArgs
    if ($LASTEXITCODE -ne 0) { throw "Phase-2 preflight failed" }
    return
}

New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$lockFile = Join-Path $projectRoot ".run\review-phase2-static\$resolvedRunId.lock"
if (Test-Path -LiteralPath $lockFile) {
    $owner = Get-Content -LiteralPath $lockFile -ErrorAction SilentlyContinue
    throw "Another Phase-2 runner may be active (lock: $lockFile; owner: $owner)"
}
Set-Content -LiteralPath $lockFile -Value $PID

try {
    if ($Stage -in @("All", "Grid")) {
        $pending = [System.Collections.Generic.Queue[object]]::new()
        foreach ($step in @(4, 2, 1)) {
            foreach ($shard in 0..($shardCount - 1)) {
                $complete = Join-Path $outputDir "grid-step-$step-shard-$shard-of-$shardCount-complete.json"
                if ($Resume -and (Test-Path -LiteralPath $complete)) {
                    Write-Host "Grid step $step shard $shard/$shardCount already complete; skipping"
                    continue
                }
                $pending.Enqueue([PSCustomObject]@{ Step = $step; Shard = $shard })
            }
        }
        Write-Host "CHARON Phase-2 exhaustive static-grid runner"
        Write-Host "  Parallelism: $Parallelism; shards/grid: $shardCount"
        Write-Host "  Pending:     $($pending.Count) shard(s)"
        Write-Host "  Output:      $outputDir"
        Write-Host "  Logs:        $logDir"
        $active = @()
        while ($pending.Count -gt 0 -or $active.Count -gt 0) {
            while ($pending.Count -gt 0 -and $active.Count -lt $Parallelism) {
                $task = $pending.Dequeue()
                $stdout = Join-Path $logDir "grid-step-$($task.Step)-shard-$($task.Shard).stdout.log"
                $stderr = Join-Path $logDir "grid-step-$($task.Step)-shard-$($task.Shard).stderr.log"
                $arguments = @($nodeScriptArgument, "--config", $configArgument, "--stage", "grid", "--run",
                    "--grid-step", [string]$task.Step, "--shard-index", [string]$task.Shard,
                    "--shard-count", [string]$shardCount, "--run-id", $resolvedRunId)
                if ($Smoke) { $arguments += "--smoke" }
                if ($Resume) { $arguments += "--resume" }
                $process = Start-Process -FilePath "node" -ArgumentList $arguments -WorkingDirectory $projectRoot `
                    -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
                $completion = Join-Path $outputDir "grid-step-$($task.Step)-shard-$($task.Shard)-of-$shardCount-complete.json"
                $active += [PSCustomObject]@{ Process = $process; Task = $task; Stdout = $stdout; Stderr = $stderr; Completion = $completion }
                Write-Host "Started grid step $($task.Step) shard $($task.Shard)/$shardCount (PID $($process.Id))"
            }
            Start-Sleep -Seconds 2
            $remaining = @()
            foreach ($job in $active) {
                if (-not $job.Process.HasExited) { $remaining += $job; continue }
                $job.Process.WaitForExit(); $job.Process.Refresh(); $code = $job.Process.ExitCode
                if ($code -ne 0 -and -not (Test-Path -LiteralPath $job.Completion)) {
                    Write-Host "Grid step $($job.Task.Step) shard $($job.Task.Shard) failed; stderr tail:"
                    if (Test-Path -LiteralPath $job.Stderr) { Get-Content -LiteralPath $job.Stderr -Tail 30 }
                    throw "Phase-2 grid shard exited with code $code"
                }
                Write-Host "Grid step $($job.Task.Step) shard $($job.Task.Shard)/$shardCount complete"
            }
            $active = $remaining
        }
    }

    if ($Stage -in @("All", "Finalize")) {
        $arguments = @($nodeScriptArgument, "--config", $configArgument, "--stage", "finalize", "--run",
            "--shard-count", [string]$shardCount, "--run-id", $resolvedRunId)
        if ($Smoke) { $arguments += "--smoke" }
        Write-Host "Finalizing continuous constrained search and frozen development assessment..."
        & node @arguments
        if ($LASTEXITCODE -ne 0) { throw "Phase-2 finalization failed" }
    }
} finally {
    if (Test-Path -LiteralPath $lockFile) { Remove-Item -LiteralPath $lockFile -Force }
}
