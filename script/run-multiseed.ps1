param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("scenario1-common", "scenario1-baselines", "scenario5-sensitivity", "scenario5-v2", "single-loop", "recovery-local", "recovery-swarm")]
    [string]$Scenario,
    [int[]]$Seeds = (1..20),
    [int]$Steps = 1000,
    [int]$Rounds = 200,
    [int]$Transactions = 1000,
    [int]$Cycles = 100,
    [int]$DelayMinMs = 8000,
    [int]$DelayMaxMs = 15000
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $projectRoot
try {
    if ($Scenario -eq "recovery-local") {
        & "$PSScriptRoot\start-experiment-stack.ps1" -Nodes
        Start-Sleep -Seconds 12
    }
    foreach ($seed in $Seeds) {
        Write-Host "=== $Scenario seed=$seed ==="
        switch ($Scenario) {
            "scenario1-common" {
                node script/scenario1_common_workload.js --seed $seed --transactions $Transactions
            }
            "scenario1-baselines" {
                node script/scenario1_baseline_suite.js --seed $seed --transactions $Transactions
            }
            "scenario5-sensitivity" {
                node script/scenario5_convergence_sensitivity.js --seed $seed --steps $Steps --rounds $Rounds
            }
            "scenario5-v2" {
                node script/scenario5_convergence_sensitivity.js --protocol-v2 --seed $seed --steps $Steps --rounds $Rounds
            }
            "single-loop" {
                node script/scenario4_single_loop.js --seed $seed --cycles $Cycles --delay-min-ms $DelayMinMs --delay-max-ms $DelayMaxMs
            }
            "recovery-local" {
                node script/scenario6_weight_recovery.js --mode local --seed $seed --steps $Steps
            }
            "recovery-swarm" {
                & "$PSScriptRoot\start-experiment-stack.ps1" -Nodes -Aggregator -Workers 29 -Seed $seed -Aggregation median -RecoveryStabilizationAlpha 0.15
                Start-Sleep -Seconds 15
                try {
                    $health = Invoke-RestMethod -Uri "http://127.0.0.1:3000/health" -TimeoutSec 10
                    if ([string]$health.experimentSeed -ne [string]$seed) {
                        throw "Aggregator seed mismatch: expected $seed, got $($health.experimentSeed)"
                    }
                    if ([string]$health.aggregationStrategy -ne "median") {
                        throw "Aggregator strategy mismatch: expected median, got $($health.aggregationStrategy)"
                    }
                    Write-Host "Verified aggregator seed=$($health.experimentSeed), strategy=$($health.aggregationStrategy)"
                    node script/scenario6_weight_recovery.js --mode swarm --seed $seed --steps $Steps
                } finally {
                    & "$PSScriptRoot\stop-experiment-stack.ps1"
                }
            }
        }
        if ($LASTEXITCODE -ne 0) { throw "$Scenario failed for seed $seed" }
    }
} finally {
    if ($Scenario -eq "recovery-local") {
        & "$PSScriptRoot\stop-experiment-stack.ps1"
    }
    Pop-Location
}
