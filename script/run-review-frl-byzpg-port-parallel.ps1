param(
    [switch]$Run,
    [switch]$Resume,
    [ValidateRange(1, 4)]
    [int]$Parallelism = 2
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $projectRoot "configs\review-frl-baseline-persistent-closure-v1.json"
$config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
$runId = "intrinsic-four-byzpg-port-development-01"
$logRoot = Join-Path $projectRoot ".run\review-frl-byzpg-port"
$lockFile = Join-Path $logRoot "runner.lock"
$outputRoot = Join-Path $projectRoot "evidence\review-frl-byzpg-port-training\$runId"
New-Item -ItemType Directory -Force -Path $logRoot | Out-Null

$jobs = @()
foreach ($variant in $config.byzpgPort.variants) {
    foreach ($condition in $config.byzpgPort.conditions) {
        foreach ($seed in $config.byzpgPort.trainingSeeds) {
            $directory = Join-Path $projectRoot "evidence\review-frl-byzpg-port-training\$runId\$($variant.id)\$($condition.id)\training-seed-$seed"
            $complete = Join-Path $directory "complete.json"
            if (Test-Path -LiteralPath $complete) {
                Write-Host "ByzPG $($variant.id)/$($condition.id)/$seed complete; skipping"
                continue
            }
            if (Test-Path -LiteralPath $directory) {
                if ($Resume) {
                    # Optimizer/trajectory state is intentionally not serialized. Preserve the
                    # interrupted directory for diagnosis, then restart only this exact job.
                    if (-not $Run) {
                        Write-Host "Incomplete ByzPG job would be archived and restarted with -Run: $directory"
                    } else {
                    $resolvedOutputRoot = [System.IO.Path]::GetFullPath($outputRoot).TrimEnd('\') + '\'
                    $resolvedDirectory = [System.IO.Path]::GetFullPath($directory)
                    if (-not $resolvedDirectory.StartsWith($resolvedOutputRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
                        throw "Refusing to archive an incomplete directory outside the expected output root: $resolvedDirectory"
                    }
                    $quarantineRoot = Join-Path $logRoot "incomplete"
                    New-Item -ItemType Directory -Force -Path $quarantineRoot | Out-Null
                    $stamp = [DateTime]::UtcNow.ToString("yyyyMMddTHHmmssfffZ")
                    $quarantineName = "$($variant.id)__$($condition.id)__seed-$seed__$stamp"
                    $quarantinePath = Join-Path $quarantineRoot $quarantineName
                    Move-Item -LiteralPath $resolvedDirectory -Destination $quarantinePath
                    Write-Host "Archived incomplete ByzPG job to $quarantinePath; restarting it from its frozen seed"
                    }
                } else {
                    throw "Refusing to overwrite incomplete ByzPG directory: $directory"
                }
            }
            $jobs += [pscustomobject]@{
                Name = "byzpg-$($variant.id)-$($condition.id)-seed-$seed"
                Arguments = @(
                    "script/train_byzpg_intrinsic_four_port.js", "--run",
                    "--variant", $variant.id,
                    "--condition", $condition.id,
                    "--training-seed", [string]$seed,
                    "--run-id", $runId
                )
                Complete = $complete
            }
        }
    }
}

Write-Host "CHARON faithful ByzPG port parallel runner"
Write-Host "  Parallelism: $Parallelism"
Write-Host "  Pending:     $($jobs.Count) job(s)"
Write-Host "  Matrix:      2 frozen variants x 3 conditions x 5 seeds"
Write-Host "  Output:      evidence\review-frl-byzpg-port-training\$runId"
Write-Host "  Logs:        $logRoot"
Write-Host "  Scope:       faithful CHARON-domain port; not exact or author-validated ByzPG/DecByzPG"
if (-not $Run) {
    Write-Host "Preflight passed. No computation was run (add -Run)."
    exit 0
}

$lock = $null
$writer = $null
try {
    try { $lock = [System.IO.File]::Open($lockFile, "CreateNew", "Write", "None") }
    catch { throw "Another ByzPG-port runner is active, or a stale lock exists at $lockFile" }
    $writer = New-Object System.IO.StreamWriter($lock)
    $writer.WriteLine("PID=$PID started=$([DateTime]::UtcNow.ToString('o'))")
    $writer.Flush()

    $pending = New-Object "System.Collections.Generic.Queue[object]"
    foreach ($job in $jobs) { $pending.Enqueue($job) }
    $active = @()
    try {
        while ($pending.Count -gt 0 -or $active.Count -gt 0) {
            while ($pending.Count -gt 0 -and $active.Count -lt $Parallelism) {
                $job = $pending.Dequeue()
                $stdout = Join-Path $logRoot "$($job.Name).stdout.log"
                $stderr = Join-Path $logRoot "$($job.Name).stderr.log"
                $process = Start-Process -FilePath "node" -ArgumentList $job.Arguments -WorkingDirectory $projectRoot `
                    -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
                $active += [pscustomobject]@{
                    Name = $job.Name
                    Process = $process
                    Stdout = $stdout
                    Stderr = $stderr
                    Complete = $job.Complete
                }
                Write-Host "Started $($job.Name) (PID $($process.Id))"
            }
            if ($active.Count -eq 0) { continue }
            Start-Sleep -Seconds 2
            $remaining = @()
            foreach ($job in $active) {
                if (-not $job.Process.HasExited) { $remaining += $job; continue }
                $job.Process.WaitForExit()
                $exitCode = $job.Process.ExitCode
                $checkpointComplete = Test-Path -LiteralPath $job.Complete
                if (-not $checkpointComplete -or ($null -ne $exitCode -and $exitCode -ne 0)) {
                    $tail = if (Test-Path -LiteralPath $job.Stderr) {
                        (Get-Content -LiteralPath $job.Stderr -Tail 30) -join [Environment]::NewLine
                    } else { "No stderr log was produced." }
                    throw "$($job.Name) failed (exit=$exitCode; complete=$checkpointComplete)`n$tail"
                }
                if ($null -eq $exitCode) {
                    Write-Host "$($job.Name) complete (checkpoint verified; Windows exit code unavailable)"
                } else {
                    Write-Host "$($job.Name) complete"
                }
            }
            $active = $remaining
        }
    } catch {
        foreach ($job in $active) {
            if (-not $job.Process.HasExited) { Stop-Process -Id $job.Process.Id -Force -ErrorAction SilentlyContinue }
        }
        throw
    }
} finally {
    if ($null -ne $writer) { $writer.Dispose() } elseif ($null -ne $lock) { $lock.Dispose() }
    if (Test-Path -LiteralPath $lockFile) { Remove-Item -LiteralPath $lockFile -Force }
}

Write-Host "Faithful ByzPG port training matrix complete."
