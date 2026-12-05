param(
    [switch]$Compile,
    [switch]$Run,
    [int]$Repetitions = 30,
    [int]$Warmup = 3,
    [string]$Seed = "Charon2026-geometric-median-fraud-proof",
    [string]$RunId = "scenario3-geometric-median-fraud-proof-canonical-01"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    if ($Compile) {
        npm run compile:geometric-median-fraud-proof
        if ($LASTEXITCODE -ne 0) { throw "Circuit compilation exited with code $LASTEXITCODE" }
    }
    $arguments = @(
        "run", "benchmark:scenario3", "--",
        "--repetitions", $Repetitions,
        "--warmup", $Warmup,
        "--seed", $Seed,
        "--run-id", $RunId
    )
    if ($Run) { $arguments += "--run" }
    & npm @arguments
    if ($LASTEXITCODE -ne 0) { throw "Scenario 3 benchmark exited with code $LASTEXITCODE" }
} finally {
    Pop-Location
}
