param(
    [ValidateSet("All", "Training", "Postprocess", "Smoke")]
    [string]$Stage = "All",
    [switch]$Run,
    [switch]$Resume,
    [ValidateSet("Diagnostic", "Confirmation", "All")]
    [string]$Scope = "All",
    [ValidateRange(1, 5)]
    [int]$Parallelism = 2
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $projectRoot "configs\review-a5-projection-boundary-persistent-v1.json"
$config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
$trainingRunId = $config.outputDefaults.trainingRunId
$logRoot = Join-Path $projectRoot ".run\review-a5-projection-persistent"
$lockFile = Join-Path $logRoot "runner.lock"
New-Item -ItemType Directory -Force -Path $logRoot | Out-Null

Push-Location $projectRoot
try { $conditions = @(& node script/train_persistent_intrinsic_four_frl_closure.js --config configs/review-a5-projection-boundary-persistent-v1.json --list-conditions) }
finally { Pop-Location }
if ($LASTEXITCODE -ne 0 -or $conditions.Count -ne 5) { throw "Expected exactly five frozen A5 persistent conditions" }

if (-not $Run) {
    Write-Host "CHARON A5 persistent projection-boundary preflight"
    Write-Host "  Conditions:  $($conditions.Count) (clean; targeted/projection at 9/30 and 12/30)"
    Write-Host "  Seeds:       diagnostic 7201; held 7211--7214; evaluation 7251--7260"
    Write-Host "  Feedback:    attacked aggregate broadcast through all 20 rounds"
    Write-Host "  Target:      coordinate_3_lower frozen from development seed 1181"
    Write-Host "  Parallelism: $Parallelism"
    Write-Host "Preflight passed. No computation was run (add -Run)."
    exit 0
}

function Invoke-Queue {
    param([System.Collections.Generic.Queue[object]]$Pending)
    $active = @()
    try {
        Write-Host "A5 persistent-feedback training runner"
        Write-Host "  Pending:     $($Pending.Count) job(s)"
        Write-Host "  Parallelism: $Parallelism"
        Write-Host "  Logs:        $logRoot"
        while ($Pending.Count -gt 0 -or $active.Count -gt 0) {
            while ($Pending.Count -gt 0 -and $active.Count -lt $Parallelism) {
                $job = $Pending.Dequeue(); $stdout = Join-Path $logRoot "$($job.Name).stdout.log"
                $stderr = Join-Path $logRoot "$($job.Name).stderr.log"
                $process = Start-Process -FilePath "node" -ArgumentList $job.Arguments -WorkingDirectory $projectRoot `
                    -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
                $active += [pscustomobject]@{ Name=$job.Name; Process=$process; Complete=$job.Complete; Stderr=$stderr }
                Write-Host "Started $($job.Name) (PID $($process.Id))"
            }
            if ($active.Count -eq 0) { continue }
            Start-Sleep -Seconds 2; $remaining = @()
            foreach ($job in $active) {
                if (-not $job.Process.HasExited) { $remaining += $job; continue }
                $job.Process.WaitForExit(); $job.Process.Refresh(); $complete = Test-Path -LiteralPath $job.Complete
                if ($complete) { try { $complete = (Get-Content -LiteralPath $job.Complete -Raw | ConvertFrom-Json).complete -eq $true }
                    catch { $complete = $false } }
                if (($null -eq $job.Process.ExitCode -or $job.Process.ExitCode -eq 0) -and $complete) {
                    Write-Host "$($job.Name) complete (checkpoint verified)"; continue
                }
                $tail = if (Test-Path -LiteralPath $job.Stderr) { Get-Content -LiteralPath $job.Stderr -Tail 40 } else { @() }
                throw "$($job.Name) failed; completion=$complete`n$($tail -join [Environment]::NewLine)"
            }
            $active = $remaining
        }
    } finally { foreach ($job in $active) { if (-not $job.Process.HasExited) {
        Stop-Process -Id $job.Process.Id -Force -ErrorAction SilentlyContinue } } }
}

$lock = $null; $writer = $null
try {
    try { $lock = [System.IO.File]::Open($lockFile, "CreateNew", "Write", "None") }
    catch { throw "Another A5 persistent runner is active, or a stale lock exists at $lockFile" }
    $writer = New-Object System.IO.StreamWriter($lock); $writer.WriteLine("PID=$PID started=$([DateTime]::UtcNow.ToString('o'))"); $writer.Flush()

    if ($Stage -eq "Smoke") {
        $smokeConditions = @("weiszfeld_10__clean", "weiszfeld_10__targeted_actor_bias_b9__persistent",
            "weiszfeld_10__projection_boundary_b9__persistent")
        foreach ($condition in $smokeConditions) {
            Push-Location $projectRoot
            try { & node script/train_persistent_intrinsic_four_frl_closure.js --config configs/review-a5-projection-boundary-persistent-v1.json `
                --smoke --run --condition $condition }
            finally { Pop-Location }
            if ($LASTEXITCODE -ne 0) { throw "Smoke training failed: $condition" }
        }
        Push-Location $projectRoot
        try { & node script/evaluate_persistent_intrinsic_four_frl_closure.js --config configs/review-a5-projection-boundary-persistent-v1.json `
            --smoke --run --resume --training-run-id $config.outputDefaults.smokeRunId `
            --run-id intrinsic-four-projection-boundary-persistent-evaluation-smoke-01 `
            --conditions ($smokeConditions -join ",") }
        finally { Pop-Location }
        if ($LASTEXITCODE -ne 0) { throw "Smoke evaluation failed" }
        exit 0
    }

    if ($Stage -eq "All" -or $Stage -eq "Training") {
        $jobs = @()
        if ($Scope -eq "Diagnostic" -or $Scope -eq "All") { foreach ($condition in $conditions) {
            $jobs += [pscustomobject]@{ Condition=$condition; Seed=[int]$config.seedGovernance.diagnosticTrainingSeed } } }
        if ($Scope -eq "Confirmation" -or $Scope -eq "All") { foreach ($condition in $conditions) {
            foreach ($seed in $config.seedGovernance.heldTrainingSeeds) {
                $jobs += [pscustomobject]@{ Condition=$condition; Seed=[int]$seed } } } }
        $pending = New-Object "System.Collections.Generic.Queue[object]"
        foreach ($job in $jobs) {
            $directory = Join-Path $projectRoot "evidence\$($config.outputDefaults.trainingFolder)\$trainingRunId\$($job.Condition)\training-seed-$($job.Seed)"
            $complete = Join-Path $directory "complete.json"
            if (Test-Path -LiteralPath $complete) { try { if ((Get-Content -LiteralPath $complete -Raw | ConvertFrom-Json).complete) {
                Write-Host "$($job.Condition) seed $($job.Seed) already complete; skipping"; continue } } catch {} }
            if (Test-Path -LiteralPath $directory) { throw "Incomplete condition directory exists at $directory" }
            $pending.Enqueue([pscustomobject]@{ Name="a5-$($job.Condition)-seed-$($job.Seed)";
                Arguments=@("script/train_persistent_intrinsic_four_frl_closure.js", "--config",
                    "configs/review-a5-projection-boundary-persistent-v1.json", "--run", "--condition", $job.Condition,
                    "--training-seed", [string]$job.Seed, "--run-id", $trainingRunId); Complete=$complete })
        }
        Invoke-Queue -Pending $pending
    }

    if ($Stage -eq "All" -or $Stage -eq "Postprocess") {
        Push-Location $projectRoot
        try {
            $evaluationArgs = @("script/evaluate_persistent_intrinsic_four_frl_closure.js", "--config",
                "configs/review-a5-projection-boundary-persistent-v1.json", "--run", "--training-run-id", $trainingRunId,
                "--run-id", $config.outputDefaults.evaluationRunId)
            if ($Resume) { $evaluationArgs += "--resume" }
            & node @evaluationArgs
            if ($LASTEXITCODE -ne 0) { throw "A5 persistent held evaluation failed" }
            & node script/analyze_review_a5_projection_boundary_persistent.js --config `
                configs/review-a5-projection-boundary-persistent-v1.json --run
            if ($LASTEXITCODE -ne 0) { throw "A5 persistent analysis failed" }
            $python = if (Test-Path -LiteralPath "E:\Miniconda\python.exe") { "E:\Miniconda\python.exe" } else { "python" }
            & $python script/generate_review_a5_projection_persistent_figure.py --config `
                configs/review-a5-projection-boundary-persistent-v1.json
            if ($LASTEXITCODE -ne 0) { throw "A5 persistent figure generation failed" }
            $analysisDir = Join-Path $projectRoot "evidence\$($config.outputDefaults.analysisFolder)\$($config.outputDefaults.analysisRunId)"
            Copy-Item -LiteralPath (Join-Path $analysisDir "review_a5_projection_boundary_persistent.pdf") `
                -Destination (Join-Path $projectRoot "assets\current\review_a5_projection_boundary_persistent.pdf") -Force
            Copy-Item -LiteralPath (Join-Path $analysisDir "review_a5_projection_boundary_persistent.png") `
                -Destination (Join-Path $projectRoot "assets\current\review_a5_projection_boundary_persistent.png") -Force
        } finally { Pop-Location }
    }
} finally {
    if ($null -ne $writer) { $writer.Dispose() } elseif ($null -ne $lock) { $lock.Dispose() }
    if (Test-Path -LiteralPath $lockFile) { Remove-Item -LiteralPath $lockFile -Force }
}
