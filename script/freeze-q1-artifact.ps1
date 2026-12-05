param(
    [string]$RunId = "charon-q1-artifact-20260808",
    [string]$OutputRoot = "release",
    [switch]$AllowIncomplete
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $projectRoot
$releaseRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot $OutputRoot))
if (-not $releaseRoot.StartsWith($projectRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw "OutputRoot must remain inside the CHARON project"
}
$runIdBytes = [Text.Encoding]::UTF8.GetBytes($RunId)
$runIdHasher = [Security.Cryptography.SHA256]::Create()
try { $stageTag = ([BitConverter]::ToString($runIdHasher.ComputeHash($runIdBytes))).Replace("-", "").Substring(0, 6).ToLowerInvariant() }
finally { $runIdHasher.Dispose() }
# Keep the staging path deliberately short: several frozen evidence manifests have long canonical names,
# and Windows PowerShell Copy-Item still observes the legacy MAX_PATH limit on some hosts.
$snapshot = Join-Path $releaseRoot ".s-$stageTag"
$zip = Join-Path $releaseRoot "$RunId.zip"
$bundle = Join-Path $releaseRoot "$RunId.bundle"

$requiredCanonicalEvidence = @(
    "evidence/post-final-safe-gate-ood/safe-gate-ood-calibration-canonical-01/summary.json",
    "evidence/post-final-safe-gate-ood/safe-gate-conformal-evaluation-canonical-01/summary.json",
    "evidence/post-final-byzantine-aggregation/normalized-low-norm-weiszfeld-canonical-01/diagnostic-index.json",
    "evidence/post-final-analysis/post-final-summary.json",
    "evidence/post-final-action-symmetry/action-coordinate-symmetry-centered-five-canonical-01/summary.json",
    "evidence/scenario1-centered-five/centered-five-dagger-sac-gate-development-01/gate.json",
    "evidence/post-final-centered-five-aggregation/centered-five-aggregation-operator-pilot-01/diagnostic-seed-701/gate.json",
    "evidence/scenario1-centered-five-federated/centered-five-coordinate-median-federated-gate-development-01/gate.json"
)
$missing = @($requiredCanonicalEvidence | Where-Object { -not (Test-Path $_) })
if ($missing.Count -and -not $AllowIncomplete) {
    throw "Canonical post-final evidence is incomplete: $($missing -join ', '). Run reproduce:post-final -- -Mode Canonical or use -AllowIncomplete for a non-release snapshot."
}
if (Test-Path $snapshot) { throw "Refusing to overwrite $snapshot" }
if (Test-Path $zip) { throw "Refusing to overwrite $zip" }
New-Item -ItemType Directory -Force -Path $snapshot | Out-Null

$sourceDirectories = @("configs", "contracts", "circuits", "script", "test")
foreach ($directory in $sourceDirectories) {
    Copy-Item -LiteralPath (Join-Path $projectRoot $directory) -Destination (Join-Path $snapshot $directory) -Recurse
}
$rootFiles = @("package.json", "package-lock.json", "requirements.txt", "hardhat.config.js", ".gitignore",
    "README.md", "REPRODUCE.md", "POST_FINAL_EXPERIMENT_PROTOCOL.md",
    "E0_E5_ROADMAP_STATUS.md", "E5_FIXED_RUNTIME_REPLICATION_RESULTS.md", "CLAIM_MATRIX.md")
foreach ($file in $rootFiles) { if (Test-Path $file) { Copy-Item -LiteralPath $file -Destination $snapshot } }

$evidenceDirectories = @(
    "evidence/scenario5-v291/v292-byzantine-robustness-training-development-01",
    "evidence/scenario1-v291/v294-locked-final-evaluation-01",
    "evidence/e5-fixed-runtime/e5-fixed-runtime-replication-canonical-01",
    "evidence/e2c-benchmark/e2c-public-benchmark-canonical-01",
    "evidence/e4b-public",
    "evidence/scenario3/scenario3-geometric-median-fraud-proof-canonical-01",
    "evidence/scenario3/scenario3-geometric-median-testnet-canonical-01",
    "evidence/post-final-safe-gate-ood/safe-gate-ood-calibration-canonical-01",
    "evidence/post-final-safe-gate-ood/safe-gate-conformal-evaluation-canonical-01",
    "evidence/post-final-byzantine-aggregation/normalized-low-norm-weiszfeld-canonical-01",
    "evidence/post-final-action-symmetry/action-coordinate-symmetry-centered-five-canonical-01",
    "evidence/scenario5-centered-five/centered-five-dagger-sac-training-ensemble-01",
    "evidence/scenario1-centered-five/centered-five-dagger-sac-gate-development-01",
    "evidence/post-final-centered-five-aggregation/centered-five-aggregation-operator-pilot-01",
    "evidence/scenario5-centered-five-federated/centered-five-coordinate-median-federated-training-ensemble-01",
    "evidence/scenario1-centered-five-federated/centered-five-coordinate-median-federated-gate-development-01",
    "evidence/post-final-analysis"
)
foreach ($directory in $evidenceDirectories) {
    if (Test-Path $directory) {
        $destination = Join-Path $snapshot $directory
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destination) | Out-Null
        Copy-Item -LiteralPath $directory -Destination $destination -Recurse
    }
}

if (Get-ChildItem $snapshot -Recurse -Force -Filter ".env") {
    throw "Safety check failed: an .env file entered the artifact snapshot"
}

$sourceCommit = (& git rev-parse HEAD).Trim()
$sourceDirty = @(& git status --porcelain)
$metadata = [ordered]@{
    schemaVersion = 1
    runId = $RunId
    createdAtUtc = (Get-Date).ToUniversalTime().ToString("o")
    sourceRepositoryCommit = $sourceCommit
    sourceWorktreeDirtyPathCount = $sourceDirty.Count
    canonicalEvidenceComplete = ($missing.Count -eq 0)
    note = "This clean snapshot commit freezes the selected source, configurations, trained checkpoints, and evidence. It intentionally excludes .env, node_modules, caches, deployments, and transient logs."
}
$metadata | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $snapshot "ARTIFACT_METADATA.json") -Encoding utf8

& git -C $snapshot init --quiet
if ($LASTEXITCODE -ne 0) { throw "git init failed" }
& git -C $snapshot config core.longpaths true
& git -C $snapshot config user.name "CHARON Artifact Builder"
& git -C $snapshot config user.email "artifact@charon.invalid"
& git -C $snapshot add --all
& git -C $snapshot commit --quiet -m "Freeze CHARON Q1 experimental artifact $RunId"
if ($LASTEXITCODE -ne 0) { throw "artifact snapshot commit failed" }
$artifactCommit = (& git -C $snapshot rev-parse HEAD).Trim()
$status = @(& git -C $snapshot status --porcelain)
if ($status.Count) { throw "Artifact snapshot is not clean after commit" }
Set-Content -LiteralPath (Join-Path $releaseRoot "$RunId-IMMUTABLE_COMMIT.txt") -Value $artifactCommit -Encoding ascii

# A self-contained Git bundle preserves the immutable history; the ZIP is the DOI upload artifact.
& git -C $snapshot bundle create $bundle --all
if ($LASTEXITCODE -ne 0) { throw "git bundle creation failed" }
& git -C $snapshot archive --format=zip --output=$zip HEAD
if ($LASTEXITCODE -ne 0) { throw "git archive creation failed" }

$checksums = @($zip, $bundle) | ForEach-Object {
    [ordered]@{ file = Split-Path -Leaf $_; bytes = (Get-Item $_).Length;
        sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $_).Hash.ToLowerInvariant() }
}
$checksums | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $releaseRoot "$RunId-SHA256SUMS.json") -Encoding utf8
@"
Upload $([IO.Path]::GetFileName($zip)) to Zenodo (or an institutional repository), reserve/publish the record,
then record the returned DOI together with artifact commit $artifactCommit and the SHA-256 manifest.
DOI minting is intentionally not automated because it requires the owner's repository account and publication authority.
"@ | Set-Content -LiteralPath (Join-Path $releaseRoot "$RunId-DOI-HANDOFF.txt") -Encoding utf8

Write-Host "Clean artifact snapshot: $snapshot"
Write-Host "Immutable artifact commit: $artifactCommit"
Write-Host "DOI upload ZIP: $zip"
Write-Host "Git bundle: $bundle"
