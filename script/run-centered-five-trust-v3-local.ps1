param(
    [switch]$Run,
    [string]$RunId = "centered-five-e1-e3-trust-v3-local-01",
    [string]$Config = "configs/centered-five-e1-e3-trust-v3-local-v1.json"
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$arguments = @(
    "script/run_centered_five_trust_v3_local.js",
    "--config", $Config,
    "--run-id", $RunId
)
if ($Run) { $arguments += "--run" }

Push-Location $repoRoot
try {
    & node @arguments
    if ($LASTEXITCODE -ne 0) { throw "Centered-five trust V3 runner failed with exit code $LASTEXITCODE" }
}
finally {
    Pop-Location
}
