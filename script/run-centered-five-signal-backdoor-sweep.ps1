param(
    [ValidateSet("All", "Training", "Evaluation")][string]$Stage = "All",
    [switch]$Run,
    [switch]$Resume,
    [ValidateRange(1, 2)][int]$Parallelism = 2
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$config = "configs/post-final-centered-five-signal-backdoor-sweep-v1.json"
$trainingRunId = "centered-five-signal-backdoor-sweep-training-canonical-01"
$evaluationRunId = "centered-five-signal-backdoor-sweep-gate-canonical-01"
$conditions = @("clean",
    "telemetry_inversion_b3", "telemetry_inversion_b6", "telemetry_inversion_b9",
    "reward_sign_flip_b3", "reward_sign_flip_b6", "reward_sign_flip_b9",
    "targeted_backdoor_b3", "targeted_backdoor_b6", "targeted_backdoor_b9")
$federationSeeds = @(1021, 1022, 1023)
$logDir = Join-Path $root ".run/centered-five-signal-backdoor-sweep/$trainingRunId"
$trainingRoot = Join-Path $root "evidence/post-final-centered-five-signal-backdoor-sweep-training/$trainingRunId"
$lockStream = $null

function Test-ConditionComplete([string]$Condition) {
    $conditionRoot = Join-Path $trainingRoot $Condition
    if (-not (Test-Path (Join-Path $conditionRoot "training-index.json"))) { return $false }
    foreach ($seed in $federationSeeds) {
        if (-not (Test-Path (Join-Path $conditionRoot "algorithm-seed-$seed/complete.json"))) {
            return $false
        }
    }
    return $true
}

function Start-Condition([string]$Condition) {
    $stdout = Join-Path $logDir "$Condition.stdout.log"
    $stderr = Join-Path $logDir "$Condition.stderr.log"
    $args = @("script/train_v286_federated_sac.js", "--config", $config,
        "--federation-seeds", "1021,1022,1023", "--poison-condition", $Condition,
        "--run-id", $trainingRunId)
    if ($Run) { $args += "--run" }
    if ($Resume) { $args += "--resume" }
    $process = Start-Process -FilePath (Get-Command node).Source -ArgumentList $args `
        -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr `
        -WindowStyle Hidden -PassThru
    return [pscustomobject]@{ Condition=$Condition; Process=$process; Stdout=$stdout; Stderr=$stderr }
}

Push-Location $root
try {
    if ($Stage -in @("All", "Training")) {
        New-Item -ItemType Directory -Force -Path $logDir | Out-Null
        $lockPath = Join-Path $logDir ".runner.lock"
        try {
            $lockStream = [System.IO.File]::Open($lockPath,
                [System.IO.FileMode]::OpenOrCreate,
                [System.IO.FileAccess]::ReadWrite,
                [System.IO.FileShare]::None)
        } catch [System.IO.IOException] {
            throw "Another signal/backdoor sweep runner is already active. Do not launch a duplicate process."
        }

        $existing = @($conditions | Where-Object { Test-Path (Join-Path $trainingRoot $_) })
        if (-not $Resume -and $existing.Count -gt 0) {
            throw "Existing signal/backdoor evidence detected for: $($existing -join ', '). Re-run with -Resume; existing checkpoints will not be overwritten."
        }

        Write-Host "Centered-five signal/backdoor 3-6-9 sweep (parallelism=$Parallelism)"
        $pending = [System.Collections.Generic.Queue[string]]::new()
        foreach ($condition in $conditions) {
            if ($Resume -and (Test-ConditionComplete $condition)) {
                Write-Host "Condition $condition already complete; skipping"
                continue
            }
            $pending.Enqueue($condition)
        }
        $active = @()
        while ($pending.Count -gt 0 -or $active.Count -gt 0) {
            while ($pending.Count -gt 0 -and $active.Count -lt $Parallelism) {
                $condition = $pending.Dequeue(); $job = Start-Condition $condition
                $active += $job; Write-Host "Started $condition (PID $($job.Process.Id))"
            }
            Start-Sleep -Seconds 2
            $remaining = @()
            foreach ($job in $active) {
                if (-not $job.Process.HasExited) { $remaining += $job; continue }
                $job.Process.WaitForExit(); $job.Process.Refresh()
                $exitCode = $job.Process.ExitCode
                # Windows PowerShell can occasionally expose a null ExitCode for a
                # redirected child even after HasExited. A complete, indexed
                # condition is the authoritative success marker in that case.
                if ($null -eq $exitCode -and (Test-ConditionComplete $job.Condition)) {
                    $exitCode = 0
                }
                if ($exitCode -ne 0) {
                    $tail = if (Test-Path $job.Stderr) { (Get-Content $job.Stderr -Tail 30) -join "`n" } else { "" }
                    throw "Condition $($job.Condition) failed with exit $exitCode`n$tail"
                }
                Write-Host "Condition $($job.Condition) complete"
            }
            $active = $remaining
        }
    }
    if ($Stage -in @("All", "Evaluation")) {
        $args = @("script/evaluate_v291_feedback_byzantine.js", "--config", $config,
            "--training-dir", $trainingRoot, "--run-id", $evaluationRunId)
        if ($Run) { $args += "--run" }
        if ($Resume) { $args += "--resume" }
        & node @args
        if ($LASTEXITCODE -ne 0) { throw "Signal/backdoor sweep evaluation failed" }
    }
} finally {
    if ($null -ne $lockStream) { $lockStream.Dispose() }
    Pop-Location
}
