param(
    [string]$PackageName = "AI_REVIEW_PACKAGE_CHARON_SAC_20260729"
)

$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$packageDir = Join-Path $root $PackageName
$zipPath = "$packageDir.zip"

if (Test-Path -LiteralPath $packageDir) {
    throw "Refusing to overwrite existing package directory: $packageDir"
}
if (Test-Path -LiteralPath $zipPath) {
    throw "Refusing to overwrite existing ZIP: $zipPath"
}

New-Item -ItemType Directory -Path $packageDir | Out-Null

function Copy-PackageFile {
    param([string]$Source, [string]$Destination)
    $sourcePath = Join-Path $root $Source
    if (-not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) {
        throw "Missing required package file: $sourcePath"
    }
    $destinationPath = Join-Path $packageDir $Destination
    $destinationParent = Split-Path -Parent $destinationPath
    New-Item -ItemType Directory -Path $destinationParent -Force | Out-Null
    Copy-Item -LiteralPath $sourcePath -Destination $destinationPath
}

function Copy-PackageTree {
    param([string]$Source, [string]$Destination)
    $sourcePath = Join-Path $root $Source
    if (-not (Test-Path -LiteralPath $sourcePath -PathType Container)) {
        throw "Missing required package directory: $sourcePath"
    }
    $destinationPath = Join-Path $packageDir $Destination
    New-Item -ItemType Directory -Path $destinationPath -Force | Out-Null
    Get-ChildItem -LiteralPath $sourcePath -File -Recurse | ForEach-Object {
        $relative = $_.FullName.Substring($sourcePath.Length).TrimStart('\')
        $target = Join-Path $destinationPath $relative
        New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
        Copy-Item -LiteralPath $_.FullName -Destination $target
    }
}

Copy-PackageFile "CHARON_SAC_AI_REVIEW_README.md" "README.md"

$docs = @(
    "EXPERIMENT_PROTOCOL_V2_3.md",
    "V23_FEASIBILITY_AUDIT_PROTOCOL.md",
    "V23_FEASIBILITY_AUDIT_RESULTS.md",
    "CHARON_V2_2_AUDIT.md",
    "DEVELOPMENT_NEGATIVE_EVIDENCE_V2_0.md",
    "DEVELOPMENT_NEGATIVE_EVIDENCE_V2_1.md",
    "REPRESENTATIONAL_CEILING_AUDIT_PROTOCOL.md",
    "REPRESENTATIONAL_CEILING_AUDIT_RESULTS.md",
    "TRAINING_DYNAMICS_ABLATION_PROTOCOL.md",
    "TRAINING_DYNAMICS_ABLATION_RESULTS.md",
    "CLAIM_MATRIX.md"
)
foreach ($file in $docs) { Copy-PackageFile $file (Join-Path "docs" $file) }

$configs = @(
    "configs/protocol-v2.3-sac-development-candidate.json",
    "configs/protocol-v2.2-development-candidate.json",
    "configs/experiment-protocol-v2.3.json",
    "configs/acheron-paper-routing-profiles.json",
    "configs/v23-feasibility-audit.json",
    "configs/representational-ceiling-audit.json"
)
foreach ($file in $configs) { Copy-PackageFile $file (Join-Path "configs" (Split-Path $file -Leaf)) }

$code = @(
    "script/SACAgent.js",
    "script/scenario5_sac_v23.js",
    "script/export_scenario5_sac_v23_models.js",
    "script/evaluate_scenario1_sac_v23.js",
    "script/analyze_scenario1_sac_v23.js",
    "script/evaluate_acheron_paper_profiles.js",
    "script/audit_relay_aware_topk.js",
    "script/audit_preference_regime_ceiling.js",
    "script/audit_preference_simple_switch.js",
    "script/lib/controller-v2.js",
    "script/lib/controller-v23.js",
    "script/lib/sac-v23-evaluation.js",
    "script/lib/scenario1-sac-v23.js",
    "script/lib/scenario1-v2.js",
    "script/lib/scenario1-v2-audit.js",
    "script/lib/scenario1-v2-workload.js",
    "script/lib/v23-feasibility.js",
    "script/lib/maut.js",
    "script/lib/protocol-v2.js",
    "script/lib/scenario1-frozen.js",
    "script/lib/experiment.js",
    "script/rng.js"
)
foreach ($file in $code) { Copy-PackageFile $file (Join-Path "code" $file) }

$tests = @(
    "test/sacAgentV23.unit.test.js",
    "test/v23Feasibility.unit.test.js",
    "test/controllerV2.unit.test.js",
    "test/scenario1V2.unit.test.js",
    "test/scenario1V2Workload.unit.test.js"
)
foreach ($file in $tests) { Copy-PackageFile $file (Join-Path "tests" (Split-Path $file -Leaf)) }

Copy-PackageFile "package.json" "reproduction/package.json"
Copy-PackageFile "package-lock.json" "reproduction/package-lock.json"

$trainingRoot = Join-Path $root "evidence/scenario5-v23-sac/scenario5-v231-sac-neutral-pilot-01"
if (-not (Test-Path -LiteralPath $trainingRoot -PathType Container)) {
    throw "Missing SAC training evidence: $trainingRoot"
}
$trainingPatterns = @(
    "*_manifest.json",
    "scenario5_sac_convergence_*.csv",
    "scenario5_sac_decision_trace_*.csv",
    "scenario5_sac_summary_*.json",
    "scenario5_sac_worker_trace_*.csv"
)
foreach ($seedDir in Get-ChildItem -LiteralPath $trainingRoot -Directory | Sort-Object Name) {
    $targetDir = Join-Path $packageDir (Join-Path "evidence/training" $seedDir.Name)
    New-Item -ItemType Directory -Path $targetDir -Force | Out-Null
    foreach ($pattern in $trainingPatterns) {
        Get-ChildItem -LiteralPath $seedDir.FullName -File -Filter $pattern | ForEach-Object {
            Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $targetDir $_.Name)
        }
    }
}

Copy-PackageTree "evidence/scenario1-training/scenario1-sac-frozen-ensemble-v231-01" "evidence/frozen-models"
Copy-PackageTree "evidence/scenario1-v23-sac/scenario1-sac-v231-development-01" "evidence/scenario1-development"
Copy-PackageTree "evidence/acheron-profiles/acheron-paper-profiles-development-01" "evidence/acheron-profiles"
Copy-PackageTree "evidence/representational-audit" "evidence/representational-audit"
Copy-PackageTree "evidence/v23-feasibility" "evidence/v23-feasibility"

$files = Get-ChildItem -LiteralPath $packageDir -File -Recurse | Sort-Object FullName
$inventory = foreach ($file in $files) {
    [pscustomobject]@{
        path = $file.FullName.Substring($packageDir.Length).TrimStart('\').Replace('\', '/')
        bytes = $file.Length
        sha256 = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    }
}
$inventory | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $packageDir "inventory.json") -Encoding utf8

$forbiddenNames = Get-ChildItem -LiteralPath $packageDir -File -Recurse | Where-Object {
    $_.Name -match '^\.env' -or $_.Name -match 'private.*key|secret'
}
if ($forbiddenNames) {
    throw "Potential secret-bearing filename was included: $($forbiddenNames.FullName -join ', ')"
}

Compress-Archive -LiteralPath $packageDir -DestinationPath $zipPath -CompressionLevel Optimal
$zipHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
$zipSize = (Get-Item -LiteralPath $zipPath).Length
Write-Host "Package directory: $packageDir"
Write-Host "ZIP:               $zipPath"
Write-Host "Files:             $((Get-ChildItem -LiteralPath $packageDir -File -Recurse).Count)"
Write-Host "ZIP bytes:         $zipSize"
Write-Host "ZIP SHA-256:       $zipHash"
