param(
    [ValidateSet("Verify", "Tests", "Outputs", "All")]
    [string]$Stage = "Verify",
    [switch]$Install,
    [string]$PythonExe = "python",
    [string]$RunId = "centered-five-artifact-acceptance-01"
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $projectRoot

if ($Install) {
    Write-Host "=== Installing locked Node and Python dependencies ==="
    npm ci
    if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }
    & $PythonExe -m pip install -r requirements.txt
    if ($LASTEXITCODE -ne 0) { throw "Python requirements installation failed" }
}

$runTests = $Stage -in @("Tests", "All")
$runOutputs = $Stage -in @("Outputs", "All")
$runVerify = $Stage -in @("Verify", "All")

if ($runTests) {
    Write-Host "=== Trust V3 deterministic state-machine tests ==="
    $env:APPDATA = Join-Path $projectRoot ".run\hardhat-appdata"
    $env:LOCALAPPDATA = Join-Path $projectRoot ".run\hardhat-localappdata"
    New-Item -ItemType Directory -Force -Path $env:APPDATA,$env:LOCALAPPDATA | Out-Null
    npx hardhat test test/centeredFiveTrustV3.unit.test.js test/centeredFiveTrustV3.contract.test.js
    if ($LASTEXITCODE -ne 0) { throw "Trust V3 acceptance tests failed" }
}

if ($runOutputs) {
    Write-Host "=== Regenerating centered-five tables and figures from frozen evidence ==="
    & $PythonExe script/generate_centered_five_artifact_outputs.py
    if ($LASTEXITCODE -ne 0) { throw "Centered-five table/figure generation failed" }
}

if ($runVerify -or $Stage -in @("Tests", "Outputs")) {
    Write-Host "=== Verifying canonical evidence, checksums, actor identity, and claim boundaries ==="
    $output = "evidence/artifact-acceptance/$RunId/acceptance.json"
    node script/verify_centered_five_artifact.js --output $output
    if ($LASTEXITCODE -ne 0) { throw "Centered-five artifact acceptance failed" }
}

Write-Host "Centered-five artifact reproduction stage '$Stage' complete."
