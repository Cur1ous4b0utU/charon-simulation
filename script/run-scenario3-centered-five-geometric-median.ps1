param(
    [switch]$Compile,
    [switch]$Run,
    [int]$Repetitions = 30,
    [int]$Warmup = 3,
    [string]$Seed = "Charon2026-centered-five-geometric-median-fraud-proof",
    [string]$RunId = "scenario3-centered-five-geometric-median-fraud-proof-canonical-01"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$circuits = "centered_five_geometric_median_initial,centered_five_geometric_median_distance,centered_five_geometric_median_inverse,centered_five_geometric_median_coordinate"
Push-Location $root
try {
    if ($Compile) {
        node circuits/compile.js --circuits $circuits
        if ($LASTEXITCODE -ne 0) { throw "Centered-five circuit compilation exited with code $LASTEXITCODE" }

        # snarkjs exports Solidity verifier sources, but Hardhat does not know
        # about them until its artifact cache is rebuilt.  Keep this inside the
        # compile stage so `-Compile -Run` can proceed directly to the local EVM
        # benchmark instead of failing after the expensive circuit setup.
        npx hardhat compile
        if ($LASTEXITCODE -ne 0) { throw "Hardhat verifier compilation exited with code $LASTEXITCODE" }
    }
    $arguments = @(
        "script/run_centered_five_geometric_median_fraud_benchmark.js",
        "--repetitions", $Repetitions,
        "--warmup", $Warmup,
        "--seed", $Seed,
        "--run-id", $RunId
    )
    if ($Run) { $arguments += "--run" }
    & node @arguments
    if ($LASTEXITCODE -ne 0) { throw "Centered-five Scenario 3 benchmark exited with code $LASTEXITCODE" }
} finally {
    Pop-Location
}
