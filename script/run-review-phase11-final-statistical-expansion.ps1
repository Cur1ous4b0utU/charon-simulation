param(
    [ValidateSet("All", "Central", "Federation", "Learned", "Evaluation")]
    [string]$Stage = "All",
    [switch]$Run,
    [switch]$Resume,
    [switch]$Smoke,
    [ValidateRange(1, 3)]
    [int]$Parallelism = 2
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$main = Get-Content (Join-Path $projectRoot "configs\review-phase11-final-statistical-expansion-v1.json") -Raw | ConvertFrom-Json
$central = Get-Content (Join-Path $projectRoot "configs\review-phase11-central-training-v1.json") -Raw | ConvertFrom-Json
$federation = Get-Content (Join-Path $projectRoot "configs\review-phase11-charon-federation-v1.json") -Raw | ConvertFrom-Json
$learned = Get-Content (Join-Path $projectRoot "configs\review-phase11-byzpg-inspired-rfa-sac-v1.json") -Raw | ConvertFrom-Json
$logRoot = Join-Path $projectRoot ".run\review-phase11-final-statistics"
$lockFile = Join-Path $logRoot "runner.lock"
$script:Phase11Processes = @()
New-Item -ItemType Directory -Force -Path $logRoot | Out-Null

function Invoke-NodeChecked([string[]]$Arguments) {
    Push-Location $projectRoot
    try { & node @Arguments; if ($LASTEXITCODE -ne 0) { throw "Node stage failed: node $($Arguments -join ' ')" } }
    finally { Pop-Location }
}

function Invoke-SeedShards {
    param([string]$Name, [string]$Script, [string]$Config, [string]$SeedFlag,
        [int[]]$Seeds, [string]$OutputRoot, [string[]]$ExtraArguments = @(), [switch]$RequireTerminalTensors)
    $pending = New-Object System.Collections.Generic.Queue[int]
    foreach ($seed in $Seeds) {
        $seedDir = Join-Path $OutputRoot "algorithm-seed-$seed"
        $complete = Join-Path $seedDir "complete.json"
        $terminal = Join-Path $seedDir "terminal-local-tensors.json"
        if ((Test-Path $complete) -and (-not $RequireTerminalTensors -or (Test-Path $terminal))) {
            Write-Host "$Name seed $seed already complete; skipping"; continue
        }
        if ((Test-Path $seedDir) -and -not $Resume) { throw "$Name seed $seed is incomplete; rerun with -Resume" }
        $pending.Enqueue($seed)
    }
    Write-Host "  $Name pending: $($pending.Count); parallelism=$Parallelism"
    $active = @()
    while ($pending.Count -gt 0 -or $active.Count -gt 0) {
        while ($pending.Count -gt 0 -and $active.Count -lt $Parallelism) {
            $seed = $pending.Dequeue(); $stdout = Join-Path $logRoot "$Name-$seed.stdout.log"
            $stderr = Join-Path $logRoot "$Name-$seed.stderr.log"
            $arguments = @($Script, '--config', $Config, '--run', '--ensemble-shard', $SeedFlag, [string]$seed) + $ExtraArguments
            if ($Resume -and (Test-Path (Join-Path $OutputRoot "algorithm-seed-$seed"))) { $arguments += '--resume' }
            $process = Start-Process node -ArgumentList $arguments -WorkingDirectory $projectRoot `
                -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
            $script:Phase11Processes += $process
            $active += [pscustomobject]@{ Seed=$seed; Process=$process; Stdout=$stdout; Stderr=$stderr }
            Write-Host "Started $Name seed $seed (PID $($process.Id))"
        }
        if ($active.Count -eq 0) { continue }; Start-Sleep -Seconds 2; $remaining = @()
        foreach ($job in $active) {
            if (-not $job.Process.HasExited) { $remaining += $job; continue }
            $job.Process.WaitForExit(); $job.Process.Refresh(); $exitCode = $job.Process.ExitCode
            $seedDir = Join-Path $OutputRoot "algorithm-seed-$($job.Seed)"
            $verified = Test-Path (Join-Path $seedDir "complete.json")
            if ($RequireTerminalTensors) { $verified = $verified -and (Test-Path (Join-Path $seedDir "terminal-local-tensors.json")) }
            if ($verified -and ($null -eq $exitCode -or $exitCode -eq 0)) {
                Write-Host "$Name seed $($job.Seed) complete (checkpoint verified)"; continue
            }
            $tail = if (Test-Path $job.Stderr) { Get-Content $job.Stderr -Tail 30 } else { @() }
            throw "$Name seed $($job.Seed) failed; checkpoint=$verified exit=$exitCode`n$($tail -join [Environment]::NewLine)"
        }
        $active = $remaining
    }
}

Write-Host "CHARON Phase-11 final statistical expansion runner"
Write-Host "  Stage:       $Stage; smoke=$Smoke; parallelism=$Parallelism"
Write-Host "  Primary:     CHARON - finite MPC (38 frozen targets)"
Write-Host "  Secondary:   objective-matched causal optimizer (diagnostic only)"
Write-Host "  Learned:     ByzPG-inspired; not exact and not author validated"
Write-Host "  Canonical:   20 central + 20 federated + 20 learned + 20 crossed workloads"
Write-Host "  Robustness:  exact terminal local tensors; 9/30; FedAvg and Weiszfeld-10"
if (-not $Run) { Write-Host "Preflight passed. No training/evaluation was run (add -Run)."; exit 0 }

$lock = $null
try {
    if (Test-Path -LiteralPath $lockFile) {
        $stale = $true
        try {
            $lockText = Get-Content -LiteralPath $lockFile -Raw
            if ($lockText -match 'PID=(\d+)') {
                $existingProcess = Get-Process -Id ([int]$Matches[1]) -ErrorAction SilentlyContinue
                $stale = $null -eq $existingProcess
            }
        } catch { $stale = $false }
        if ($stale) { Remove-Item -LiteralPath $lockFile -Force }
    }
    try { $lock = [System.IO.File]::Open($lockFile, 'CreateNew', 'Write', 'None') }
    catch { throw "Another Phase-11 runner is active, or a stale lock exists at $lockFile" }
    $lockBytes = [Text.Encoding]::UTF8.GetBytes("PID=$PID started=$([DateTime]::UtcNow.ToString('o'))")
    $lock.Write($lockBytes, 0, $lockBytes.Length); $lock.Flush()
    if ($Smoke) {
        $centralDir = "evidence/$($central.outputDefaults.trainingFolder)/$($central.outputDefaults.smokeTrainingRunId)"
        if ($Stage -in @('All','Central')) {
            $a = @('script/train_v28_cumulative_sac.js','--config','configs/review-phase11-central-training-v1.json','--smoke','--run')
            if ($Resume) { $a += '--resume' }; Invoke-NodeChecked $a
        }
        if ($Stage -in @('All','Federation')) {
            $a = @('script/train_v286_federated_sac.js','--config','configs/review-phase11-charon-federation-v1.json',
                '--smoke','--run','--centralized-dir',$centralDir)
            if ($Resume) { $a += '--resume' }; Invoke-NodeChecked $a
        }
        if ($Stage -in @('All','Learned')) {
            $a = @('script/train_centered_five_byzpg_inspired_rfa_sac.js','--config',
                'configs/review-phase11-byzpg-inspired-rfa-sac-v1.json','--smoke','--run')
            if ($Resume) { $a += '--resume' }; Invoke-NodeChecked $a
        }
        if ($Stage -in @('All','Evaluation')) {
            $a = @('script/evaluate_review_phase11_final_statistics.js','--smoke','--run')
            if ($Resume) { $a += '--resume' }; Invoke-NodeChecked $a
        }
        exit 0
    }

    $centralRoot = Join-Path $projectRoot "evidence\$($central.outputDefaults.trainingFolder)\$($central.outputDefaults.trainingRunId)"
    $centralRelative = "evidence/$($central.outputDefaults.trainingFolder)/$($central.outputDefaults.trainingRunId)"
    $federationRoot = Join-Path $projectRoot "evidence\$($federation.outputDefaults.trainingFolder)\$($federation.outputDefaults.trainingRunId)"
    $learnedRoot = Join-Path $projectRoot "evidence\$($learned.outputDefaults.trainingFolder)\$($learned.outputDefaults.trainingRunId)"
    if ($Stage -in @('All','Central')) {
        Invoke-SeedShards -Name central -Script 'script/train_v28_cumulative_sac.js' `
            -Config 'configs/review-phase11-central-training-v1.json' -SeedFlag '--algorithm-seeds' `
            -Seeds $main.seedGovernance.centralTrainingSeeds -OutputRoot $centralRoot
        $a = @('script/train_v28_cumulative_sac.js','--config','configs/review-phase11-central-training-v1.json','--run','--resume')
        Invoke-NodeChecked $a
    }
    if ($Stage -in @('All','Federation')) {
        Invoke-SeedShards -Name federation -Script 'script/train_v286_federated_sac.js' `
            -Config 'configs/review-phase11-charon-federation-v1.json' -SeedFlag '--federation-seeds' `
            -Seeds $main.seedGovernance.federationSeeds -OutputRoot $federationRoot `
            -ExtraArguments @('--centralized-dir', $centralRelative) -RequireTerminalTensors
        $a = @('script/train_v286_federated_sac.js','--config','configs/review-phase11-charon-federation-v1.json',
            '--run','--resume','--centralized-dir',$centralRelative)
        Invoke-NodeChecked $a
    }
    if ($Stage -in @('All','Learned')) {
        Invoke-SeedShards -Name learned -Script 'script/train_centered_five_byzpg_inspired_rfa_sac.js' `
            -Config 'configs/review-phase11-byzpg-inspired-rfa-sac-v1.json' -SeedFlag '--training-seeds' `
            -Seeds $main.seedGovernance.learnedBaselineTrainingSeeds -OutputRoot $learnedRoot
        $a = @('script/train_centered_five_byzpg_inspired_rfa_sac.js','--config',
            'configs/review-phase11-byzpg-inspired-rfa-sac-v1.json','--run','--resume')
        Invoke-NodeChecked $a
    }
    if ($Stage -in @('All','Evaluation')) {
        $a = @('script/evaluate_review_phase11_final_statistics.js','--run')
        if ($Resume) { $a += '--resume' }; Invoke-NodeChecked $a
    }
} finally {
    foreach ($process in $script:Phase11Processes) {
        if ($null -ne $process -and -not $process.HasExited) {
            Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
        }
    }
    if ($null -ne $lock) { $lock.Dispose() }
    if (Test-Path $lockFile) { Remove-Item $lockFile -Force }
}
