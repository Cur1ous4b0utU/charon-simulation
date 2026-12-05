param(
    [switch]$Send,
    [switch]$Resume,
    [switch]$InspectRun,
    [switch]$DeployCurrent,
    [int]$Count = 3,
    [string]$Network = "baseSepolia",
    [string]$Seed = "Charon2026-geometric-median-testnet",
    [string]$RunId = "scenario3-geometric-median-testnet-01"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    $arguments = @(
        "script/collect_geometric_median_testnet_evidence.js",
        "--count", $Count,
        "--network", $Network,
        "--seed", $Seed,
        "--run-id", $RunId
    )
    if ($Send) { $arguments += "--send" }
    if ($Resume) { $arguments += "--resume" }
    if ($InspectRun) { $arguments += "--inspect-run" }
    if ($DeployCurrent) { $arguments += "--deploy-current" }
    & node @arguments
    if ($LASTEXITCODE -ne 0) { throw "Geometric-median testnet collector exited with code $LASTEXITCODE" }
} finally {
    Pop-Location
}
