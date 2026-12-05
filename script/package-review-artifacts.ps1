param(
    [switch]$CreateArchives,
    [string]$Label = "review-artifacts"
)

$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$archiveRoot = Join-Path $root "archive"
New-Item -ItemType Directory -Force -Path $archiveRoot | Out-Null
$stamp = (Get-Date).ToUniversalTime().ToString("yyyyMMdd-HHmmss")
$manifestPath = Join-Path $archiveRoot "$Label-$stamp.manifest.json"

$sourceRoots = @("contracts", "circuits", "script", "test", "configs", "zktls-benchmark")
$cryptoRoots = @("build/zkp")
$rootSourceNames = @(
    "package.json", "package-lock.json", "hardhat.config.js", "requirements.txt",
    "REPRODUCE.md", "IMPLEMENTATION_REVISION_REPORT.md", "SCENARIO1_FRL_HELDOUT_REPORT.md",
    "SCENARIO3_ENGINEERING_REPORT.md", "SCENARIO6_EXPERIMENT_REPORT.md", "ZKTLS_ENGINEERING_REPORT.md",
    "Author Clarifications.md", "CLAIM_MATRIX.md", "PUBLICATION_EVIDENCE_MAP.md",
    "PACKAGE_MAP.md", "artifact-manifest.json", "manuscript/CHARON_REVISED_MANUSCRIPT.md",
    "metrics/scenario1_4system_comparison/gen.py", "metrics/scenario2_security/gen.py",
    "metrics/scenario3_zkml_gas/gen.py", "metrics/scenario4_timescale/gen.py",
    "metrics/scenario5_convergence/gen.py", "metrics/scenario6_weight_recovery/gen.py"
)
$evidenceRelativeRoots = @(
    "evidence/scenario1-training/scenario1-frl-frozen-ensemble-robust-v1",
    "evidence/scenario1-heldout/scenario1-frl-heldout-robust-v1",
    "evidence/scenario1-heldout/scenario1-frl-load-sweep-robust-v1",
    "evidence/scenario2/scenario2-negative-canonical-01",
    "evidence/local-e2e/local-e2e-canonical-02",
    "evidence/real-e2e/pilot-e2e-01",
    "evidence/scenario3/scenario3-robust-aggregation-canonical-01",
    "evidence/scenario3/scenario3-integrated-fast-loop-canonical-01",
    "evidence/scenario3/scenario3-vdfv2-optimized-canonical-01",
    "evidence/scenario3/scenario3-testnet-vdfv2-gas-01",
    "evidence/zktls/reclaim-zktls-canonical-02",
    "evidence/zktls/reclaim-zktls-testnet-01",
    "evidence/scenario4-paired/scenario4-paired-canonical-01",
    "metrics/scenario5_convergence",
    "evidence/scenario6-ablation/scenario6-self-healing-canonical-01"
)
$evidenceRelativeFilePatterns = @(
    "metrics/scenario5_aggregation_robustness_seed*.csv",
    "metrics/scenario5_convergence_sensitivity_*_manifest.json",
    "metrics/scenario5_dqn_sensitivity_seed*.csv",
    "metrics/scenario5_frl_checkpoints_seed*.json",
    "metrics/scenario5_frl_convergence_seed*.csv",
    "metrics/scenario5_summary_seed*.json",
    "metrics/scenario5_tensor_robustness_seed*.csv",
    "metrics/scenario5_worker_trace_seed*.csv"
)

function Get-RelativePath([string]$Path) {
    $resolved = [System.IO.Path]::GetFullPath($Path)
    $prefix = $root.TrimEnd('\') + '\'
    if (-not $resolved.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Path is outside repository root: $resolved"
    }
    return $resolved.Substring($prefix.Length).Replace('\', '/')
}

function Get-Entry([System.IO.FileInfo]$File, [string]$Role) {
    return [pscustomobject][ordered]@{
        path = Get-RelativePath $File.FullName
        role = $Role
        bytes = $File.Length
        sha256 = (Get-FileHash -LiteralPath $File.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    }
}

function Remove-VerifiedArchiveStage([string]$Path) {
    $resolvedArchive = [System.IO.Path]::GetFullPath($archiveRoot).TrimEnd('\') + '\'
    $resolvedPath = [System.IO.Path]::GetFullPath($Path)
    if (-not $resolvedPath.StartsWith($resolvedArchive, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing to remove staging path outside archive directory: $resolvedPath"
    }
    if (-not (Test-Path -LiteralPath $resolvedPath -PathType Container)) {
        throw "Archive staging directory does not exist: $resolvedPath"
    }
    Remove-Item -LiteralPath $resolvedPath -Recurse -Force
}

$sourceFiles = New-Object System.Collections.Generic.List[System.IO.FileInfo]
foreach ($relativeRoot in $sourceRoots) {
    $absoluteRoot = Join-Path $root $relativeRoot
    if (-not (Test-Path -LiteralPath $absoluteRoot)) { continue }
    Get-ChildItem -LiteralPath $absoluteRoot -File -Recurse | Where-Object {
        $_.FullName -notmatch '[\\/]node_modules[\\/]' -and
        $_.Name -notin @('.env', '.env.local')
    } | ForEach-Object { $sourceFiles.Add($_) }
}
foreach ($name in $rootSourceNames) {
    $path = Join-Path $root $name
    if (Test-Path -LiteralPath $path -PathType Leaf) { $sourceFiles.Add((Get-Item -LiteralPath $path)) }
}
$sourceFiles = @($sourceFiles | Sort-Object FullName -Unique)

$cryptoFiles = New-Object System.Collections.Generic.List[System.IO.FileInfo]
foreach ($relativeRoot in $cryptoRoots) {
    $absoluteRoot = Join-Path $root ($relativeRoot.Replace('/', '\'))
    if (-not (Test-Path -LiteralPath $absoluteRoot)) {
        throw "Required cryptographic-material directory is missing: $absoluteRoot"
    }
    Get-ChildItem -LiteralPath $absoluteRoot -File -Recurse | ForEach-Object { $cryptoFiles.Add($_) }
}
$cryptoFiles = @($cryptoFiles | Sort-Object FullName -Unique)

$evidenceFiles = New-Object System.Collections.Generic.List[System.IO.FileInfo]
foreach ($relativeRoot in $evidenceRelativeRoots) {
    $absoluteRoot = Join-Path $root ($relativeRoot.Replace('/', '\'))
    if (-not (Test-Path -LiteralPath $absoluteRoot)) {
        throw "Required evidence directory is missing: $absoluteRoot"
    }
    Get-ChildItem -LiteralPath $absoluteRoot -File -Recurse | ForEach-Object { $evidenceFiles.Add($_) }
}
foreach ($relativePattern in $evidenceRelativeFilePatterns) {
    $absolutePattern = Join-Path $root ($relativePattern.Replace('/', '\'))
    $matched = @(Get-ChildItem -Path $absolutePattern -File)
    if ($matched.Count -eq 0) {
        throw "Required evidence pattern matched no files: $absolutePattern"
    }
    $matched | ForEach-Object { $evidenceFiles.Add($_) }
}
$evidenceFiles = @($evidenceFiles | Sort-Object FullName -Unique)

Write-Host "Hashing $($sourceFiles.Count) source files, $($cryptoFiles.Count) cryptographic-material files, and $($evidenceFiles.Count) revised canonical evidence files..."
$sourceEntries = @($sourceFiles | ForEach-Object { Get-Entry $_ "source" })
$cryptoEntries = @($cryptoFiles | ForEach-Object { Get-Entry $_ "cryptographic_material" })
$evidenceEntries = @($evidenceFiles | ForEach-Object { Get-Entry $_ "revised_canonical_evidence" })

$manifest = [ordered]@{
    schemaVersion = 1
    createdAtUtc = (Get-Date).ToUniversalTime().ToString("o")
    repositoryRootName = Split-Path $root -Leaf
    secretExclusions = @(".env", ".env.local", "node_modules", ".run", "scratch")
    sourceFileCount = $sourceEntries.Count
    sourceBytes = [long](($sourceEntries | Measure-Object -Property bytes -Sum).Sum)
    cryptographicMaterialFileCount = $cryptoEntries.Count
    cryptographicMaterialBytes = [long](($cryptoEntries | Measure-Object -Property bytes -Sum).Sum)
    evidenceFileCount = $evidenceEntries.Count
    evidenceBytes = [long](($evidenceEntries | Measure-Object -Property bytes -Sum).Sum)
    evidenceRoots = $evidenceRelativeRoots
    evidenceFilePatterns = $evidenceRelativeFilePatterns
    sourceFiles = $sourceEntries
    cryptographicMaterialFiles = $cryptoEntries
    evidenceFiles = $evidenceEntries
    archivesCreated = [bool]$CreateArchives
    archives = @()
}

if ($CreateArchives) {
    $sourceStage = Join-Path $archiveRoot "$Label-source-$stamp"
    New-Item -ItemType Directory -Force -Path $sourceStage | Out-Null
    foreach ($file in $sourceFiles) {
        $relative = Get-RelativePath $file.FullName
        $destination = Join-Path $sourceStage ($relative.Replace('/', '\'))
        New-Item -ItemType Directory -Force -Path (Split-Path $destination -Parent) | Out-Null
        Copy-Item -LiteralPath $file.FullName -Destination $destination
    }
    $sourceZip = Join-Path $archiveRoot "$Label-source-$stamp.zip"
    Compress-Archive -LiteralPath $sourceStage -DestinationPath $sourceZip -CompressionLevel Optimal
    Remove-VerifiedArchiveStage $sourceStage
    $manifest.archives += [ordered]@{
        role = "source"
        path = Get-RelativePath $sourceZip
        bytes = (Get-Item -LiteralPath $sourceZip).Length
        sha256 = (Get-FileHash -LiteralPath $sourceZip -Algorithm SHA256).Hash.ToLowerInvariant()
    }

    foreach ($relativeCryptoRoot in $cryptoRoots) {
        $absoluteCryptoRoot = Join-Path $root ($relativeCryptoRoot.Replace('/', '\'))
        $safeName = (Split-Path $absoluteCryptoRoot -Leaf)
        $zipPath = Join-Path $archiveRoot "$Label-cryptographic-material-$safeName-$stamp.zip"
        Compress-Archive -LiteralPath $absoluteCryptoRoot -DestinationPath $zipPath -CompressionLevel Optimal
        $manifest.archives += [ordered]@{
            role = "cryptographic_material"
            sourceRoot = $relativeCryptoRoot
            path = Get-RelativePath $zipPath
            bytes = (Get-Item -LiteralPath $zipPath).Length
            sha256 = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
        }
    }

    foreach ($relativeEvidenceRoot in $evidenceRelativeRoots) {
        $absoluteEvidenceRoot = Join-Path $root ($relativeEvidenceRoot.Replace('/', '\'))
        $safeName = (Split-Path $absoluteEvidenceRoot -Leaf)
        $zipPath = Join-Path $archiveRoot "$Label-$safeName-$stamp.zip"
        Compress-Archive -LiteralPath $absoluteEvidenceRoot -DestinationPath $zipPath -CompressionLevel Optimal
        $manifest.archives += [ordered]@{
            role = "evidence"
            sourceRoot = $relativeEvidenceRoot
            path = Get-RelativePath $zipPath
            bytes = (Get-Item -LiteralPath $zipPath).Length
            sha256 = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
        }
    }

    $scenario5Stage = Join-Path $archiveRoot "$Label-scenario5-raw-$stamp"
    New-Item -ItemType Directory -Force -Path $scenario5Stage | Out-Null
    foreach ($relativePattern in $evidenceRelativeFilePatterns) {
        $absolutePattern = Join-Path $root ($relativePattern.Replace('/', '\'))
        foreach ($file in @(Get-ChildItem -Path $absolutePattern -File)) {
            $relative = Get-RelativePath $file.FullName
            $destination = Join-Path $scenario5Stage ($relative.Replace('/', '\'))
            New-Item -ItemType Directory -Force -Path (Split-Path $destination -Parent) | Out-Null
            Copy-Item -LiteralPath $file.FullName -Destination $destination
        }
    }
    $scenario5Zip = Join-Path $archiveRoot "$Label-scenario5-raw-$stamp.zip"
    Compress-Archive -LiteralPath $scenario5Stage -DestinationPath $scenario5Zip -CompressionLevel Optimal
    Remove-VerifiedArchiveStage $scenario5Stage
    $manifest.archives += [ordered]@{
        role = "evidence"
        sourceRoot = "scenario5 raw metric patterns"
        path = Get-RelativePath $scenario5Zip
        bytes = (Get-Item -LiteralPath $scenario5Zip).Length
        sha256 = (Get-FileHash -LiteralPath $scenario5Zip -Algorithm SHA256).Hash.ToLowerInvariant()
    }
}

$manifest | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $manifestPath -Encoding utf8
Write-Host "Manifest written to $manifestPath"
if (-not $CreateArchives) {
    Write-Host "No ZIP was created. Re-run with -CreateArchives after checking free disk space."
}
