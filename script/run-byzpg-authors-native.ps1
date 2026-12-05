param(
    [string]$Python = "E:\Miniconda\python.exe",
    [ValidateSet("CartPole", "LunarLander")]
    [string]$Environment = "CartPole",
    [ValidateSet("none", "random_action", "random_unif_-1000_1000", "avg_zero")]
    [string]$Attack = "avg_zero",
    [ValidateSet("none", "mda", "centralized")]
    [string]$Agreement = "centralized",
    [ValidateSet("none", "avg", "rfa")]
    [string]$Aggregation = "rfa",
    [int]$Seed = 0,
    [int]$Workers = 13,
    [int]$Byzantine = 3,
    [switch]$Run
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$checkout = Join-Path $projectRoot "external\byzpg-authors"
$auditOutput = "evidence/review-frl-byzpg-upstream/byzpg-authors-e023935-audit-01/gate.json"

Push-Location $projectRoot
try {
    & node script/audit_byzpg_upstream.js --checkout external/byzpg-authors --output $auditOutput
    if ($LASTEXITCODE -ne 0) { throw "Pinned ByzPG source audit failed" }
} finally { Pop-Location }

if (-not (Test-Path -LiteralPath $Python)) { throw "Python executable not found: $Python" }
$Python = (Resolve-Path -LiteralPath $Python).Path
$probe = & $Python -c "import sys,json; print(json.dumps({'version':list(sys.version_info[:3])}))"
$version = $probe | ConvertFrom-Json
$compatiblePython = $version.version[0] -eq 3 -and $version.version[1] -eq 8
$dependencyProbe = $null
try {
    # Gym 0.23.1 prints its deprecation notice on stderr. Capture it separately so
    # PowerShell's Stop policy does not turn a successful import probe into an error.
    $savedErrorActionPreference = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $dependencyProbeLines = & $Python -c "import json,numpy,torch,gym; print(json.dumps({'numpy':numpy.__version__,'torch':torch.__version__,'gym':gym.__version__}))" 2>$null
    $dependencyProbeExitCode = $LASTEXITCODE
    $ErrorActionPreference = $savedErrorActionPreference
    if ($dependencyProbeExitCode -eq 0) {
        $dependencyProbe = $dependencyProbeLines | Where-Object { $_ -match '^\{' } | Select-Object -Last 1
    }
} catch {
    $ErrorActionPreference = "Stop"
    $dependencyProbe = $null
}

$learningRate = if ($Environment -eq "CartPole") { "5e-4" } else { "1e-3" }
Write-Host "ByzPG authors' native-code reproduction preflight"
Write-Host "  Checkout:    $checkout"
Write-Host "  Commit:      e023935b27ccdeff66ec3b184420da6efde70c5b"
Write-Host "  Python:      $Python ($($version.version -join '.')); expected 3.8.x"
Write-Host "  Dependencies:$dependencyProbe"
Write-Host "  Experiment:  env=$Environment workers=$Workers Byzantine=$Byzantine attack=$Attack agreement=$Agreement aggregation=$Aggregation seed=$Seed"
Write-Host "  Upstream:    options.py overrides max_trajectories to 10 and N/B to environment defaults; this wrapper does not alter that behavior."
Write-Host "  Scope:       exact execution of the pinned authors' discrete-action code; not a CHARON-domain comparator."
if (-not $Run) {
    if (-not $compatiblePython -or $null -eq $dependencyProbe) {
        Write-Host "Preflight finding: create a Python 3.8 environment with the pinned requirements before adding -Run."
    } else { Write-Host "Preflight passed. No upstream experiment was run (add -Run)." }
    exit 0
}
if (-not $compatiblePython) { throw "Native reproduction requires Python 3.8.x" }
if ($null -eq $dependencyProbe) { throw "Missing pinned ByzPG dependencies (gym 0.23.1, numpy 1.23.4, torch 1.12.1)" }

$arguments = @("run.py", "--lr", $learningRate, "--env", $Environment,
    "--num_workers", [string]$Workers, "--num_byz", [string]$Byzantine,
    "--agreement_type", $Agreement, "--attack_type", $Attack,
    "--aggregation_type", $Aggregation, "--seed", [string]$Seed)
Push-Location $checkout
try {
    & $Python @arguments
    if ($LASTEXITCODE -ne 0) { throw "Authors' native ByzPG run failed" }
} finally { Pop-Location }
Write-Host "Authors' native ByzPG run complete. Results remain inside the non-redistributed upstream checkout."
