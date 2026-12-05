param(
    [int[]]$Seeds = (1..20),
    [int]$Steps = 2700,
    [int]$Workers = 30,
    [int]$Rounds = 20,
    [string]$RunId = "scenario5-v23-sac-training-01",
    [switch]$Run,
    [switch]$Resume
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$output = Join-Path $root ("evidence\scenario5-v23-sac\" + $RunId)
$pending = @()
foreach ($seed in $Seeds) {
    if ($seed -lt 1 -or $seed -gt 20) { throw "V2.3 SAC training permits only seeds 1--20" }
    $summary = Join-Path $output ("seed-$seed\scenario5_sac_summary_v23_seed$seed.json")
    if (Test-Path -LiteralPath $summary) {
        if (-not $Resume) { throw "Refusing to overwrite completed seed $seed. Use -Resume or a fresh RunId." }
    } else { $pending += $seed }
}
Write-Host "Scenario 5 V2.3 federated SAC training plan"
Write-Host "  Seeds:       $($Seeds -join ',')"
Write-Host "  Pending:     $($pending -join ',')"
Write-Host "  Workload:    $Steps requests/worker; $Workers workers; $Rounds federation rounds"
Write-Host "  Output:      $output"
Write-Host "  Full stack:  not required; validation/final/proof stack locked"
if (-not $Run) { Write-Host "Preflight passed. Add -Run to train."; exit 0 }
foreach ($seed in $pending) {
    Write-Host "=== Scenario 5 V2.3 SAC training seed=$seed ==="
    $seedOutput = Join-Path $output "seed-$seed"
    node (Join-Path $root "script\scenario5_sac_v23.js") --run --seed $seed --steps $Steps --workers $Workers --rounds $Rounds --run-id $RunId --output-dir $seedOutput
    if ($LASTEXITCODE -ne 0) { throw "Scenario 5 V2.3 SAC seed $seed exited with code $LASTEXITCODE" }
}
Write-Host "Scenario 5 V2.3 SAC training complete: $output"
