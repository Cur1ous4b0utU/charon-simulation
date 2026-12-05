param(
    [ValidateSet("All", "UpstreamAudit", "Training", "ByzPG", "Evaluation")]
    [string]$Stage = "All",
    [switch]$Run,
    [switch]$Resume,
    [ValidateSet("Diagnostic", "Confirmation", "All")]
    [string]$TrainingScope = "Diagnostic",
    [ValidateRange(1, 5)]
    [int]$Parallelism = 2,
    [switch]$Reverse,
    [switch]$Concurrent,
    [ValidatePattern("^[A-Za-z0-9_-]*$")]
    [string]$RunnerId = "",
    [ValidateRange(0, 100000)]
    [int]$StartOffset = 0
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $projectRoot "configs\review-frl-baseline-persistent-closure-v1.json"
$config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
$trainingRunId = $config.outputDefaults.trainingRunId
$logRoot = Join-Path $projectRoot ".run\review-frl-closure"
$baseRunnerTag = if ($Reverse) { "reverse" } else { "forward" }
$runnerTag = if ($RunnerId) { "$baseRunnerTag-$RunnerId" } else { $baseRunnerTag }
$lockFile = Join-Path $logRoot $(if ($Concurrent) { "runner.$runnerTag.lock" } else { "runner.lock" })
New-Item -ItemType Directory -Force -Path $logRoot | Out-Null

if (-not $Run) {
    Write-Host "CHARON robust-FRL/persistent-feedback closure preflight"
    Write-Host "  Stage:       $Stage"
    Write-Host "  Parallelism: $Parallelism (2 recommended; 3--5 only with sufficient RAM)"
    Write-Host "  Persistent:  diagnostic=45 conditions x 1 seed; confirmation=27 primary conditions x 4 held seeds"
    Write-Host "  Train scope: $TrainingScope"
    Write-Host "  ByzPG port:  2 variants x 3 conditions x 5 training seeds"
    Write-Host "  Scope:       upstream audit + faithful CHARON port; not an exact continuous-action ByzPG reproduction"
    Write-Host "Preflight passed. No computation was run (add -Run)."
    exit 0
}

function Invoke-UpstreamAudit {
    Push-Location $projectRoot
    try {
        & node script/audit_byzpg_upstream.js --checkout external/byzpg-authors `
            --output evidence/review-frl-byzpg-upstream/byzpg-authors-e023935-audit-01/gate.json
        if ($LASTEXITCODE -ne 0) { throw "ByzPG upstream audit failed" }
    } finally { Pop-Location }
}

function Invoke-Queue {
    param([System.Collections.Generic.Queue[object]]$Pending, [string]$Label)
    $active = @()
    try {
        Write-Host "$Label parallel runner"
        Write-Host "  Parallelism: $Parallelism"
        Write-Host "  Pending:     $($Pending.Count) job(s)"
        Write-Host "  Logs:        $logRoot"
        while ($Pending.Count -gt 0 -or $active.Count -gt 0) {
            while ($Pending.Count -gt 0 -and $active.Count -lt $Parallelism) {
                $job = $Pending.Dequeue()
                if (Test-Path -LiteralPath $job.Complete) {
                    try { $alreadyComplete = (Get-Content -LiteralPath $job.Complete -Raw | ConvertFrom-Json).complete -eq $true }
                    catch { $alreadyComplete = $false }
                    if ($alreadyComplete) { Write-Host "$($job.Name) completed by another runner; skipping"; continue }
                }
                $stdout = Join-Path $logRoot "$($job.Name).$runnerTag.stdout.log"
                $stderr = Join-Path $logRoot "$($job.Name).$runnerTag.stderr.log"
                $process = Start-Process -FilePath "node" -ArgumentList $job.Arguments -WorkingDirectory $projectRoot `
                    -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
                $active += [pscustomobject]@{ Name=$job.Name; Process=$process; Stdout=$stdout;
                    Stderr=$stderr; Complete=$job.Complete }
                Write-Host "Started $($job.Name) (PID $($process.Id))"
            }
            if ($active.Count -eq 0) { continue }
            Start-Sleep -Seconds 2
            $remaining = @()
            foreach ($job in $active) {
                if (-not $job.Process.HasExited) { $remaining += $job; continue }
                $job.Process.WaitForExit(); $job.Process.Refresh(); $exitCode = $job.Process.ExitCode
                $complete = Test-Path -LiteralPath $job.Complete
                if ($complete) {
                    try { $marker = Get-Content -LiteralPath $job.Complete -Raw | ConvertFrom-Json; $complete = $marker.complete -eq $true }
                    catch { $complete = $false }
                }
                if (($null -eq $exitCode -or $exitCode -eq 0) -and $complete) {
                    Write-Host "$($job.Name) complete (checkpoint verified)"; continue
                }
                $tail = if (Test-Path -LiteralPath $job.Stderr) { Get-Content -LiteralPath $job.Stderr -Tail 40 } else { @() }
                $displayExit = if ($null -eq $exitCode) { "unavailable" } else { [string]$exitCode }
                throw "$($job.Name) failed with exit $displayExit; completion=$complete`n$($tail -join [Environment]::NewLine)"
            }
            $active = $remaining
        }
    } finally {
        foreach ($job in $active) { if (-not $job.Process.HasExited) { Stop-Process -Id $job.Process.Id -Force -ErrorAction SilentlyContinue } }
    }
}

$lock = $null; $writer = $null
try {
    try { $lock = [System.IO.File]::Open($lockFile, "CreateNew", "Write", "None") }
    catch { throw "Another robust-FRL closure runner is active, or a stale lock exists at $lockFile" }
    $writer = New-Object System.IO.StreamWriter($lock); $writer.WriteLine("PID=$PID started=$([DateTime]::UtcNow.ToString('o'))"); $writer.Flush()

    if ($Stage -eq "All" -or $Stage -eq "UpstreamAudit") { Invoke-UpstreamAudit }

    if ($Stage -eq "All" -or $Stage -eq "Training") {
        Push-Location $projectRoot
        try { $conditions = @(& node script/train_persistent_intrinsic_four_frl_closure.js --list-conditions) }
        finally { Pop-Location }
        if ($LASTEXITCODE -ne 0 -or $conditions.Count -ne 45) { throw "Persistent condition enumeration failed" }
        if ($Reverse) { [array]::Reverse($conditions) }
        $pending = New-Object "System.Collections.Generic.Queue[object]"
        $jobs = @()
        if ($TrainingScope -eq "Diagnostic" -or $TrainingScope -eq "All") {
            foreach ($condition in $conditions) { $jobs += [pscustomobject]@{ Condition=$condition; Seed=[int]$config.seedGovernance.diagnosticTrainingSeed } }
        }
        if ($TrainingScope -eq "Confirmation" -or $TrainingScope -eq "All") {
            $primaryConditions = @($conditions | Where-Object {
                $_ -match '__clean$' -or $_ -match '__(normalized|targeted_actor_bias)_b(3|6|9|12)__persistent$'
            })
            if ($primaryConditions.Count -ne 27) { throw "Expected 27 primary confirmation conditions, got $($primaryConditions.Count)" }
            foreach ($condition in $primaryConditions) { foreach ($seed in $config.seedGovernance.heldTrainingSeeds) {
                $jobs += [pscustomobject]@{ Condition=$condition; Seed=[int]$seed }
            } }
        }
        if ($jobs.Count -gt 1 -and $StartOffset -gt 0) {
            $offset = $StartOffset % $jobs.Count
            if ($offset -gt 0) {
                $jobs = @($jobs[$offset..($jobs.Count - 1)]) + @($jobs[0..($offset - 1)])
                Write-Host "Rotated $runnerTag queue by $offset/$($jobs.Count) job(s)"
            }
        }
        foreach ($item in $jobs) { $condition=$item.Condition; $seed=$item.Seed
            $directory = Join-Path $projectRoot "evidence\$($config.outputDefaults.trainingFolder)\$trainingRunId\$condition\training-seed-$seed"
            $complete = Join-Path $directory "complete.json"
            if (Test-Path -LiteralPath $complete) { Write-Host "$condition seed $seed already complete; skipping"; continue }
            if (Test-Path -LiteralPath $directory) {
                if ($Concurrent) { Write-Host "$condition seed $seed is active or incomplete in another runner; skipping"; continue }
                throw "Incomplete condition directory exists at $directory. It is intentionally not overwritten; archive it and rerun this condition."
            }
            $pending.Enqueue([pscustomobject]@{ Name="persistent-$condition-seed-$seed";
                Arguments=@("script/train_persistent_intrinsic_four_frl_closure.js", "--run", "--condition", $condition,
                    "--training-seed", [string]$seed, "--run-id", $trainingRunId); Complete=$complete })
        }
        Invoke-Queue -Pending $pending -Label "Persistent-feedback training"
    }

    if ($Stage -eq "All" -or $Stage -eq "ByzPG") {
        $pending = New-Object "System.Collections.Generic.Queue[object]"; $runId = "intrinsic-four-byzpg-port-development-01"
        foreach ($variant in $config.byzpgPort.variants) { foreach ($condition in $config.byzpgPort.conditions) {
            foreach ($seed in $config.byzpgPort.trainingSeeds) {
                $directory = Join-Path $projectRoot "evidence\review-frl-byzpg-port-training\$runId\$($variant.id)\$($condition.id)\training-seed-$seed"
                $complete = Join-Path $directory "complete.json"
                if (Test-Path -LiteralPath $complete) { Write-Host "ByzPG $($variant.id)/$($condition.id)/$seed complete; skipping"; continue }
                if (Test-Path -LiteralPath $directory) { throw "Incomplete ByzPG port directory exists at $directory" }
                $pending.Enqueue([pscustomobject]@{ Name="byzpg-$($variant.id)-$($condition.id)-seed-$seed";
                    Arguments=@("script/train_byzpg_intrinsic_four_port.js", "--run", "--variant", $variant.id,
                        "--condition", $condition.id, "--training-seed", [string]$seed, "--run-id", $runId); Complete=$complete })
            }
        } }
        Invoke-Queue -Pending $pending -Label "Faithful ByzPG port"
    }

    if ($Stage -eq "All" -or $Stage -eq "Evaluation") {
        Push-Location $projectRoot
        try {
            & node script/evaluate_persistent_intrinsic_four_frl_closure.js --run `
                --training-run-id $trainingRunId --run-id $config.outputDefaults.evaluationRunId
            if ($LASTEXITCODE -ne 0) { throw "Persistent-feedback closure evaluation failed" }
        } finally { Pop-Location }
    }
} finally {
    if ($null -ne $writer) { $writer.Dispose() } elseif ($null -ne $lock) { $lock.Dispose() }
    if (Test-Path -LiteralPath $lockFile) { Remove-Item -LiteralPath $lockFile -Force }
}
