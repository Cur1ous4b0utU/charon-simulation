param(
    [ValidateSet("All", "Persistent", "ByzPG")]
    [string]$Stage = "All",
    [switch]$Run,
    [switch]$Resume,
    [ValidateRange(1, 4)]
    [int]$Parallelism = 4
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $projectRoot "configs\review-frl-baseline-persistent-closure-v1.json"
$config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
$logRoot = Join-Path $projectRoot ".run\review-frl-shared-evaluation"
$lockFile = Join-Path $logRoot "runner.lock"
New-Item -ItemType Directory -Force -Path $logRoot | Out-Null

if (-not $Run) {
    Write-Host "CHARON shared held-seed FRL evaluation preflight"
    Write-Host "  Stage:       $Stage"
    Write-Host "  Parallelism: $Parallelism; fixed shards per campaign: 4"
    Write-Host "  Persistent:  45 conditions; 9,180 paired held rows expected"
    Write-Host "  ByzPG port:  6 variant/attack arms; 1,800 paired held rows expected"
    Write-Host "  Workloads:   shared held seeds 7251--7260"
    Write-Host "  Scope:       ByzPG port is faithful/domain-adapted, not exact or author-validated"
    Write-Host "Preflight passed. No evaluation was run (add -Run)."
    exit 0
}

$lock = $null
try {
    try {
        $lock = [System.IO.File]::Open($lockFile, [System.IO.FileMode]::CreateNew,
            [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
        $writer = New-Object System.IO.StreamWriter($lock)
        $writer.WriteLine("pid=$PID`nstarted=$([DateTime]::UtcNow.ToString('o'))")
        $writer.Flush()
    } catch {
        throw "Another shared-evaluation runner owns $lockFile"
    }

    function Split-IntoShards([object[]]$Items, [int]$Count) {
        $shards = @(); for ($index = 0; $index -lt $Count; $index++) { $shards += ,(New-Object System.Collections.ArrayList) }
        for ($index = 0; $index -lt $Items.Count; $index++) { [void]$shards[$index % $Count].Add([string]$Items[$index]) }
        return $shards
    }

    function Invoke-EvaluationCampaign([string]$Kind, [object[]]$Items, [string]$Folder,
            [string]$ShardPrefix, [string]$CanonicalRunId, [string]$Evaluator) {
        $shardCount = 4; $shards = Split-IntoShards $Items $shardCount
        $pending = New-Object "System.Collections.Generic.Queue[object]"; $shardRunIds = @()
        for ($index = 0; $index -lt $shardCount; $index++) {
            $number = $index + 1; $runId = "$ShardPrefix-$number-of-$shardCount"; $shardRunIds += $runId
            $outputDir = Join-Path $projectRoot "evidence\$Folder\$runId"; $complete = Join-Path $outputDir "complete.json"
            if (Test-Path -LiteralPath $complete) { Write-Host "$Kind shard $number/$shardCount already complete; skipping"; continue }
            if ((Test-Path -LiteralPath $outputDir) -and -not $Resume) {
                throw "Incomplete $Kind shard exists at $outputDir; rerun with -Resume"
            }
            $selector = if ($Kind -eq "persistent") { "--conditions" } else { "--arms" }
            $arguments = @($Evaluator, "--run", $selector, ($shards[$index] -join ","), "--run-id", $runId)
            if ($Resume) { $arguments += "--resume" }
            $pending.Enqueue([pscustomobject]@{ Number=$number; RunId=$runId; Arguments=$arguments;
                OutputDir=$outputDir; Complete=$complete })
        }
        Write-Host "CHARON $Kind held evaluation"
        Write-Host "  Parallelism: $Parallelism; pending shards=$($pending.Count); fixed shard count=$shardCount"
        $active = @()
        while ($pending.Count -gt 0 -or $active.Count -gt 0) {
            while ($pending.Count -gt 0 -and $active.Count -lt $Parallelism) {
                $job = $pending.Dequeue(); $stdout = Join-Path $logRoot "$($job.RunId).stdout.log"
                $stderr = Join-Path $logRoot "$($job.RunId).stderr.log"
                $process = Start-Process -FilePath "node" -ArgumentList $job.Arguments -WorkingDirectory $projectRoot `
                    -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
                $active += [pscustomobject]@{ Job=$job; Process=$process; Stdout=$stdout; Stderr=$stderr }
                Write-Host "Started $Kind shard $($job.Number)/$shardCount (PID $($process.Id))"
            }
            Start-Sleep -Seconds 2
            $remaining = @()
            foreach ($entry in $active) {
                if (-not $entry.Process.HasExited) { $remaining += $entry; continue }
                if (Test-Path -LiteralPath $entry.Job.Complete) {
                    Write-Host "$Kind shard $($entry.Job.Number)/$shardCount complete (checkpoint verified)"
                } else {
                    $details = ""; if (Test-Path -LiteralPath $entry.Stderr) {
                        $details = (Get-Content -LiteralPath $entry.Stderr -Tail 30) -join "`n"
                    }
                    throw "$Kind shard $($entry.Job.Number)/$shardCount failed without complete.json`n$details"
                }
            }
            $active = $remaining
        }
        $canonicalDir = Join-Path $projectRoot "evidence\$Folder\$CanonicalRunId"
        $canonicalComplete = Join-Path $canonicalDir "complete.json"
        if (Test-Path -LiteralPath $canonicalComplete) {
            if ($Resume) { Write-Host "$Kind canonical merge already complete; skipping"; return }
            throw "$Kind canonical output already exists at $canonicalDir"
        }
        if (Test-Path -LiteralPath $canonicalDir) { throw "Incomplete canonical merge exists at $canonicalDir" }
        Push-Location $projectRoot
        try {
            & node script/merge_review_frl_shared_evaluation.js --kind $Kind `
                --shard-run-ids ($shardRunIds -join ",") --run-id $CanonicalRunId
            if ($LASTEXITCODE -ne 0) { throw "$Kind canonical merge failed" }
        } finally { Pop-Location }
    }

    if ($Stage -eq "All" -or $Stage -eq "Persistent") {
        Push-Location $projectRoot
        try { $conditions = @(& node script/train_persistent_intrinsic_four_frl_closure.js --list-conditions) }
        finally { Pop-Location }
        if ($conditions.Count -ne 45) { throw "Expected 45 persistent conditions, got $($conditions.Count)" }
        Invoke-EvaluationCampaign "persistent" $conditions $config.outputDefaults.evaluationFolder `
            "intrinsic-four-persistent-frl-closure-held-shard" $config.outputDefaults.evaluationRunId `
            "script/evaluate_persistent_intrinsic_four_frl_closure.js"
    }
    if ($Stage -eq "All" -or $Stage -eq "ByzPG") {
        $arms = @(); foreach ($variant in $config.byzpgPort.variants) { foreach ($condition in $config.byzpgPort.conditions) {
            $arms += "$($variant.id):$($condition.id)"
        } }
        Invoke-EvaluationCampaign "byzpg" $arms "review-frl-byzpg-port-evaluation" `
            "intrinsic-four-byzpg-port-held-shard" "intrinsic-four-byzpg-port-held-gate-01" `
            "script/evaluate_byzpg_intrinsic_four_port_held.js"
    }
} finally {
    if ($null -ne $writer) { $writer.Dispose() } elseif ($null -ne $lock) { $lock.Dispose() }
    if (Test-Path -LiteralPath $lockFile) { Remove-Item -LiteralPath $lockFile -Force }
}
