param(
    [ValidateRange(1, 2)]
    [int]$Parallelism = 2,
    [int[]]$Seeds = @(722, 723, 724, 725, 726, 727, 728, 729, 730),
    [string]$RunId = "centered-five-coordinate-median-federated-training-ensemble-01"
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$config = "configs/post-final-centered-five-coordinate-median-federated-ensemble-v1.json"
$allSeeds = @(721, 722, 723, 724, 725, 726, 727, 728, 729, 730)
$allowedShardSeeds = @(722, 723, 724, 725, 726, 727, 728, 729, 730)
$invalid = @($Seeds | Where-Object { $_ -notin $allowedShardSeeds })
if ($invalid.Count -gt 0) {
    throw "Parallel shards may only contain seeds 722-730; invalid: $($invalid -join ',')"
}
if (@($Seeds | Sort-Object -Unique).Count -ne $Seeds.Count) {
    throw "Parallel seed list contains duplicates"
}

$node = (Get-Command node -ErrorAction Stop).Source
$logDir = Join-Path $projectRoot ".run\centered-five-parallel\$RunId"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$outputDir = Join-Path $projectRoot "evidence\scenario5-centered-five-federated\$RunId"
$pending = [System.Collections.Generic.Queue[int]]::new()
foreach ($seed in $Seeds) {
    $complete = Join-Path $outputDir "algorithm-seed-$seed\complete.json"
    if (Test-Path -LiteralPath $complete) {
        Write-Host "Seed $seed already complete; skipping"
    } else {
        $pending.Enqueue($seed)
    }
}
$active = @()

Write-Host "Centered-five federated ensemble parallel runner"
Write-Host "  Parallelism: $Parallelism"
Write-Host "  Pending:     $($pending.Count) seed(s)"
Write-Host "  Output:      $outputDir"
Write-Host "  Logs:        $logDir"

while ($pending.Count -gt 0 -or $active.Count -gt 0) {
    while ($pending.Count -gt 0 -and $active.Count -lt $Parallelism) {
        $seed = $pending.Dequeue()
        $stdout = Join-Path $logDir "seed-$seed.stdout.log"
        $stderr = Join-Path $logDir "seed-$seed.stderr.log"
        $arguments = @(
            "script/train_v286_federated_sac.js",
            "--config", $config,
            "--run", "--resume", "--ensemble-shard",
            "--federation-seeds", "$seed",
            "--run-id", $RunId
        )
        $process = Start-Process -FilePath $node -ArgumentList $arguments -WorkingDirectory $projectRoot `
            -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
        $active += [pscustomobject]@{ Seed = $seed; Process = $process; Stdout = $stdout; Stderr = $stderr }
        Write-Host "Started seed $seed (PID $($process.Id))"
    }

    Start-Sleep -Seconds 3
    $remaining = @()
    foreach ($job in $active) {
        if (-not $job.Process.HasExited) {
            $remaining += $job
            continue
        }
        # With redirected output, Windows PowerShell may expose a null ExitCode
        # until WaitForExit has completed the asynchronous stream drain.
        $job.Process.WaitForExit()
        $job.Process.Refresh()
        $exitCode = $job.Process.ExitCode
        $completeFile = Join-Path $outputDir "algorithm-seed-$($job.Seed)\complete.json"
        $artifactComplete = $false
        if (Test-Path -LiteralPath $completeFile) {
            try {
                $completion = Get-Content -LiteralPath $completeFile -Raw | ConvertFrom-Json
                $artifactComplete = $completion.algorithmSeed -eq $job.Seed `
                    -and $completion.nonFinite -eq $false `
                    -and $completion.canonicalModelBudget -eq $true
            } catch {
                $artifactComplete = $false
            }
        }
        # The canonical completion artifact is the authoritative result. Some
        # Windows PowerShell versions return a null ExitCode for processes with
        # redirected streams even after successful completion.
        if (-not $artifactComplete) {
            Write-Host "Seed $($job.Seed) failed; stderr tail:"
            if (Test-Path -LiteralPath $job.Stderr) { Get-Content -LiteralPath $job.Stderr -Tail 30 }
            Write-Host "stdout tail:"
            if (Test-Path -LiteralPath $job.Stdout) { Get-Content -LiteralPath $job.Stdout -Tail 30 }
            throw "Parallel seed $($job.Seed) did not produce a valid completion artifact (exit code: $exitCode)"
        }
        Write-Host "Seed $($job.Seed) complete"
    }
    $active = $remaining
}

Write-Host "All shards complete; promoting exact pilot seed 721 and writing the canonical training index..."
$finalArguments = @(
    "script/train_v286_federated_sac.js",
    "--config", $config,
    "--run", "--resume",
    "--federation-seeds", ($allSeeds -join ","),
    "--run-id", $RunId
)
& $node @finalArguments
if ($LASTEXITCODE -ne 0) {
    throw "Canonical ensemble finalization exited with code $LASTEXITCODE"
}
Write-Host "Centered-five federated ensemble complete: $outputDir"
