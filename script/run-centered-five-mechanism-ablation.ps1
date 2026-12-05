param(
    [ValidateSet("All", "Training", "Evaluation")][string]$Stage = "All",
    [switch]$Run,
    [switch]$Resume,
    [switch]$Smoke,
    [ValidateRange(1, 2)][int]$Parallelism = 2
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$trainingConfig = "configs/post-final-centered-five-mechanism-ablation-no-dagger-v1.json"
$evaluationConfig = "configs/post-final-centered-five-mechanism-ablation-evaluation-v1.json"
$trainingRunId = if ($Smoke) { "centered-five-no-dagger-training-smoke-01" } else { "centered-five-no-dagger-training-canonical-01" }
$evaluationRunId = if ($Smoke) { "centered-five-central-learning-ablation-smoke-01" } else { "centered-five-central-learning-ablation-canonical-01" }
$trainingSeeds = if ($Smoke) { @(1051) } else { @(1051, 1052, 1053, 1054, 1055) }
$trainingRoot = Join-Path $root "evidence/centered-five-mechanism-ablation-training/$trainingRunId"
$logDir = Join-Path $root ".run/centered-five-mechanism-ablation/$trainingRunId"
$lockStream = $null

function ConvertTo-NativeArgument([string]$Value) {
    if ($Value -notmatch '[\s"]') { return $Value }
    return '"' + $Value.Replace('"', '\"') + '"'
}

function Start-NodeProcess([string[]]$Arguments) {
    # Avoid Windows PowerShell Start-Process failing when the inherited
    # environment contains both Path and PATH. The child inherits this
    # console, so parallel training progress remains visible.
    $info = [System.Diagnostics.ProcessStartInfo]::new()
    $info.FileName = (Get-Command node -ErrorAction Stop).Source
    $info.Arguments = (($Arguments | ForEach-Object { ConvertTo-NativeArgument $_ }) -join ' ')
    $info.WorkingDirectory = $root
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $process = [System.Diagnostics.Process]::new()
    $process.StartInfo = $info
    if (-not $process.Start()) { throw "Could not start Node.js training process" }
    return $process
}

function Test-SeedComplete([int]$Seed) {
    $file = Join-Path $trainingRoot "algorithm-seed-$Seed/complete.json"
    $actorFile = Join-Path $trainingRoot "algorithm-seed-$Seed/frozen-actor.json"
    if (-not (Test-Path -LiteralPath $file) -or -not (Test-Path -LiteralPath $actorFile)) { return $false }
    try {
        $record = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
        $actor = Get-Content -LiteralPath $actorFile -Raw | ConvertFrom-Json
        return $record.algorithmSeed -eq $Seed -and $record.nonFinite -eq $false `
            -and $record.validationSeedsTouched -eq $false -and $record.finalSeedsTouched -eq $false
            -and $actor.protocolVersion -eq "post-final-centered-five-mechanism-ablation-no-dagger-v1" `
            -and $actor.actorParameterCount -eq 21258 `
            -and ($actor.actorArchitecture -join ',') -eq "26,128,128,10"
    } catch { return $false }
}

Push-Location $root
try {
    if ($Stage -in @("All", "Training")) {
        if (-not $Run) {
            $arguments = @("script/train_v28_cumulative_sac.js", "--config", $trainingConfig,
                "--algorithm-seeds", ($trainingSeeds -join ","), "--run-id", $trainingRunId,
                "--output-dir", $trainingRoot)
            if ($Smoke) { $arguments += "--smoke" }
            & node @arguments
            if ($LASTEXITCODE -ne 0) { throw "No-DAgger training preflight failed" }
            Write-Host "Evaluation preflight is intentionally deferred until the no-DAgger actors exist."
            return
        }
        New-Item -ItemType Directory -Force -Path $logDir | Out-Null
        $lockPath = Join-Path $logDir ".runner.lock"
        try {
            $lockStream = [System.IO.File]::Open($lockPath,
                [System.IO.FileMode]::OpenOrCreate,
                [System.IO.FileAccess]::ReadWrite,
                [System.IO.FileShare]::None)
        } catch [System.IO.IOException] {
            throw "Another centered-five mechanism-ablation runner is active. Do not launch a duplicate."
        }

        $existing = @($trainingSeeds | Where-Object {
            Test-Path (Join-Path $trainingRoot "algorithm-seed-$_") })
        if (-not $Resume -and $existing.Count -gt 0) {
            throw "Existing no-DAgger training artifacts detected for seeds $($existing -join ','). Re-run with -Resume."
        }

        Write-Host "Centered-five mechanism ablation: train only the missing no-DAgger arm"
        Write-Host "  Seeds:       $($trainingSeeds -join ',')"
        Write-Host "  Parallelism: $Parallelism"
        Write-Host "  Output:      $trainingRoot"
        $pending = [System.Collections.Generic.Queue[int]]::new()
        foreach ($seed in $trainingSeeds) {
            if ($Resume -and (Test-SeedComplete $seed)) {
                Write-Host "Seed $seed already complete; skipping"
            } else { $pending.Enqueue($seed) }
        }
        $active = @(); $node = (Get-Command node -ErrorAction Stop).Source
        while ($pending.Count -gt 0 -or $active.Count -gt 0) {
            while ($pending.Count -gt 0 -and $active.Count -lt $Parallelism) {
                $seed = $pending.Dequeue()
                $arguments = @("script/train_v28_cumulative_sac.js", "--config", $trainingConfig,
                    "--algorithm-seeds", "$seed", "--run-id", $trainingRunId,
                    "--output-dir", $trainingRoot)
                if ($Run) { $arguments += "--run" }
                if ($Resume) { $arguments += "--resume" }
                if ($Smoke) { $arguments += "--smoke" }
                $process = Start-NodeProcess $arguments
                $active += [pscustomobject]@{ Seed=$seed; Process=$process }
                Write-Host "Started seed $seed (PID $($process.Id))"
            }
            Start-Sleep -Seconds 2
            $remaining = @()
            foreach ($job in $active) {
                if (-not $job.Process.HasExited) { $remaining += $job; continue }
                $job.Process.WaitForExit(); $job.Process.Refresh(); $exitCode = $job.Process.ExitCode
                if ($Run -and -not (Test-SeedComplete $job.Seed)) {
                    throw "No-DAgger seed $($job.Seed) failed (exit code: $exitCode)"
                }
                if ($null -ne $exitCode -and $exitCode -ne 0) {
                    throw "No-DAgger seed $($job.Seed) exited with code $exitCode"
                }
                Write-Host "Seed $($job.Seed) complete"
            }
            $active = $remaining
        }

        if ($Run -and -not $Smoke) {
            Write-Host "Writing the canonical five-model no-DAgger training index..."
            $arguments = @("script/train_v28_cumulative_sac.js", "--config", $trainingConfig,
                "--run", "--resume", "--algorithm-seeds", ($trainingSeeds -join ","),
                "--run-id", $trainingRunId, "--output-dir", $trainingRoot)
            & $node @arguments
            if ($LASTEXITCODE -ne 0) { throw "No-DAgger training-index finalization failed" }
        }
    }

    if ($Stage -in @("All", "Evaluation")) {
        $arguments = @("script/evaluate_centered_five_mechanism_ablation.js",
            "--config", $evaluationConfig, "--run-id", $evaluationRunId,
            "--no-dagger-training-dir", $trainingRoot)
        if ($Run) { $arguments += "--run" }
        if ($Resume) { $arguments += "--resume" }
        if ($Smoke) { $arguments += "--smoke" }
        & node @arguments
        if ($LASTEXITCODE -ne 0) { throw "Centered-five mechanism-ablation evaluation failed" }
    }
} finally {
    if ($null -ne $lockStream) { $lockStream.Dispose() }
    Pop-Location
}
