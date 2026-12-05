param(
    [int[]]$Seeds = (1..20),
    [string]$RunId = "scenario4-paired-canonical-01",
    [int]$DurationSeconds = 180,
    [string]$OfferedLoads = "1,2,5,10,20,40,60,80",
    [int]$AggregationPeriodSeconds = 30,
    [int]$DelayMinMs = 8000,
    [int]$DelayMaxMs = 15000,
    [int]$DispatchMs = 10,
    [int]$DeadlineMs = 15000,
    [switch]$SummaryOnly,
    [switch]$SkipPlots
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$outputDir = Join-Path $root ("evidence\scenario4-paired\" + $RunId)
New-Item -ItemType Directory -Force -Path $outputDir | Out-Null

foreach ($seed in $Seeds) {
    Write-Host "=== Scenario 4 paired seed=$seed ==="
    $argsList = @(
        "script/scenario4_paired_timescale.js",
        "--seed", "$seed",
        "--run-id", "$RunId-seed$seed",
        "--output-dir", $outputDir,
        "--duration-seconds", "$DurationSeconds",
        "--offered-loads", $OfferedLoads,
        "--aggregation-period-seconds", "$AggregationPeriodSeconds",
        "--delay-min-ms", "$DelayMinMs",
        "--delay-max-ms", "$DelayMaxMs",
        "--dispatch-ms", "$DispatchMs",
        "--deadline-ms", "$DeadlineMs"
    )
    if ($SummaryOnly) { $argsList += "--summary-only" }
    & node @argsList
    if ($LASTEXITCODE -ne 0) { throw "Scenario 4 paired seed $seed failed with code $LASTEXITCODE" }
}

$seedList = ($Seeds -join ",")
& node script/analyze_scenario4_paired.js --run-id $RunId --input-dir $outputDir --seeds $seedList
if ($LASTEXITCODE -ne 0) { throw "Scenario 4 paired analysis failed with code $LASTEXITCODE" }

if (-not $SkipPlots) {
    & node script/run-scenario4-paired-plots.js --input-dir $outputDir --output-dir (Join-Path $outputDir "plots")
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "Scenario 4 paired evidence and statistics are complete, but plotting was skipped because a compatible Python runtime was not found. Run from Anaconda Prompt, set CHARON_PYTHON, or run npm run plots:scenario4-paired later."
    }
}

Write-Host "Scenario 4 paired run complete: $outputDir"
