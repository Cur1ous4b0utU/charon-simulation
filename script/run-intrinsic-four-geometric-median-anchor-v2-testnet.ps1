param(
    [switch]$Send,
    [switch]$Resume,
    [switch]$InspectRun,
    [switch]$FinalizeRun,
    [switch]$DeployCurrent,
    [int]$Count = 3,
    [string]$Network = "baseSepolia",
    [string]$Seed = "Charon2026-intrinsic-four-anchor-v2-testnet",
    [string]$RunId = "intrinsic-four-geometric-median-anchor-v2-testnet-01"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$priorProfile = $env:CHARON_GEOMETRIC_MEDIAN_FRAUD_PROFILE
$priorProving = $env:CHARON_GEOMETRIC_MEDIAN_PROVING_ARTIFACT_DIR
$priorContracts = $env:CHARON_GEOMETRIC_MEDIAN_CONTRACT_ARTIFACT_DIR
Push-Location $root
try {
    $env:CHARON_GEOMETRIC_MEDIAN_FRAUD_PROFILE = "configs/intrinsic-four-geometric-median-distance-anchor-v2.json"
    $env:CHARON_GEOMETRIC_MEDIAN_PROVING_ARTIFACT_DIR = "build/zkp/geometric_median_distance_anchor_v2"
    $env:CHARON_GEOMETRIC_MEDIAN_CONTRACT_ARTIFACT_DIR = "build/zkp/geometric_median_distance_anchor_v2/contract-artifacts"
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
    if ($FinalizeRun) { $arguments += "--finalize-run" }
    if ($DeployCurrent) { $arguments += "--deploy-current" }
    & node @arguments
    if ($LASTEXITCODE -ne 0) { throw "Intrinsic-four anchor-v2 testnet collector exited with code $LASTEXITCODE" }
} finally {
    Pop-Location
    $env:CHARON_GEOMETRIC_MEDIAN_FRAUD_PROFILE = $priorProfile
    $env:CHARON_GEOMETRIC_MEDIAN_PROVING_ARTIFACT_DIR = $priorProving
    $env:CHARON_GEOMETRIC_MEDIAN_CONTRACT_ARTIFACT_DIR = $priorContracts
}
