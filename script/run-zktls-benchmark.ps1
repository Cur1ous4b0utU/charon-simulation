param(
    [switch]$Run,
    [switch]$Send,
    [int]$Count = 10,
    [int]$Warmup = 1,
    [string]$RunId = "reclaim-zktls-canonical-01",
    [int]$TimeoutSeconds = 300,
    [string]$NodePath = ""
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$benchmarkRoot = Join-Path $projectRoot "zktls-benchmark"
$entry = Join-Path $benchmarkRoot "run_reclaim_zktls_benchmark.js"

function Test-Node22([string]$Candidate) {
    if (-not $Candidate -or -not (Test-Path -LiteralPath $Candidate)) { return $false }
    try {
        $version = & $Candidate --version
        $major = [int](($version -replace '^v', '').Split('.')[0])
        return $major -ge 22
    } catch {
        return $false
    }
}

$candidates = @()
if ($NodePath) { $candidates += $NodePath }
if ($env:CHARON_ZKTLS_NODE) { $candidates += $env:CHARON_ZKTLS_NODE }
$codexNode = Join-Path $env:USERPROFILE ".cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
$candidates += $codexNode
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCommand) { $candidates += $nodeCommand.Source }

$selectedNode = $candidates | Where-Object { Test-Node22 $_ } | Select-Object -First 1
if (-not $selectedNode) {
    throw "ZK-TLS benchmark requires Node >=22. Install Node 22/24 or pass -NodePath / set CHARON_ZKTLS_NODE."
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

Push-Location $benchmarkRoot
try {
    & $selectedNode @arguments
    if ($LASTEXITCODE -ne 0) { throw "ZK-TLS benchmark exited with code $LASTEXITCODE" }
} finally {
    Pop-Location
}
