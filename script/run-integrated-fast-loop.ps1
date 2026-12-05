param(
    [switch]$Run,
    [switch]$Send,
    [switch]$DeployCurrent,
    [int]$Count = 3,
    [int]$Warmup = 0,
    [string]$RunId = "scenario3-integrated-fast-loop-canonical-01",
    [int]$TimeoutSeconds = 900,
    [string]$RegistryAddress = "",
    [string]$NodePath = ""
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$benchmarkRoot = Join-Path $projectRoot "zktls-benchmark"
$entry = Join-Path $benchmarkRoot "run_integrated_fast_loop.js"

function Test-Node22([string]$Candidate) {
    if (-not $Candidate -or -not (Test-Path -LiteralPath $Candidate)) { return $false }
    try {
        $major = [int](((& $Candidate --version) -replace '^v', '').Split('.')[0])
        return $major -ge 22
    } catch {
        return $false
    }
}

$candidates = @()
if ($NodePath) { $candidates += $NodePath }
if ($env:CHARON_ZKTLS_NODE) { $candidates += $env:CHARON_ZKTLS_NODE }
$candidates += (Join-Path $env:USERPROFILE ".cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe")
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCommand) { $candidates += $nodeCommand.Source }
$selectedNode = $candidates | Where-Object { Test-Node22 $_ } | Select-Object -First 1
if (-not $selectedNode) {
    throw "Integrated Fast Loop requires Node >=22. Pass -NodePath or set CHARON_ZKTLS_NODE."
}

if ($Send) { $Run = $true }
$arguments = @(
    $entry,
    "--count", $Count,
    "--warmup", $Warmup,
    "--run-id", $RunId,
    "--timeout-seconds", $TimeoutSeconds
)
if ($Run) { $arguments += "--run" }
if ($Send) { $arguments += "--send" }
if ($DeployCurrent) { $arguments += "--deploy-current" }
if ($RegistryAddress) { $arguments += @("--registry-address", $RegistryAddress) }

Push-Location $benchmarkRoot
try {
    & $selectedNode @arguments
    if ($LASTEXITCODE -ne 0) { throw "Integrated Fast Loop exited with code $LASTEXITCODE" }
} finally {
    Pop-Location
}
