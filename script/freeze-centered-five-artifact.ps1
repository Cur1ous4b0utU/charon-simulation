param(
    [string]$RunId = "charon-centered-five-artifact-20260812",
    [string]$OutputRoot = "release"
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $projectRoot
$releaseRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot $OutputRoot))
if (-not $releaseRoot.StartsWith($projectRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw "OutputRoot must remain inside the CHARON project"
}

node script/verify_centered_five_artifact.js --output "evidence/artifact-acceptance/$RunId/acceptance.json"
if ($LASTEXITCODE -ne 0) { throw "Artifact acceptance failed; refusing to freeze" }

$runIdHasher = [Security.Cryptography.SHA256]::Create()
try {
    $tag = ([BitConverter]::ToString($runIdHasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($RunId)))).Replace("-", "").Substring(0,8).ToLowerInvariant()
} finally { $runIdHasher.Dispose() }
$snapshot = Join-Path $releaseRoot ".centered-five-$tag"
$zip = Join-Path $releaseRoot "$RunId.zip"
$bundle = Join-Path $releaseRoot "$RunId.bundle"
foreach ($target in @($snapshot, $zip, $bundle)) {
    if (Test-Path $target) { throw "Refusing to overwrite $target" }
}
New-Item -ItemType Directory -Force -Path $snapshot | Out-Null

function Copy-DirectoryLongPath([string]$Source, [string]$Destination) {
    New-Item -ItemType Directory -Force -Path $Destination | Out-Null
    & robocopy ([IO.Path]::GetFullPath((Join-Path $projectRoot $Source))) $Destination /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NP /XD "*-incomplete-*" | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "robocopy failed for $Source with code $LASTEXITCODE" }
}

foreach ($directory in @("configs", "contracts", "circuits", "script", "test")) {
    Copy-DirectoryLongPath $directory (Join-Path $snapshot $directory)
}
foreach ($file in @("package.json", "package-lock.json", "requirements.txt", "hardhat.config.js", ".gitignore",
    "README.md", "REPRODUCE.md", "CENTERED_FIVE_E1_E3_TRUST_V3.md", "POST_FINAL_OPERATIONAL_DIAGNOSTICS.md")) {
    if (Test-Path $file) { Copy-Item -LiteralPath $file -Destination $snapshot }
}

$evidenceDirectories = @(
    "evidence/scenario5-centered-five-geometric/centered-five-geometric-median-training-ensemble-01",
    "evidence/post-final-centered-five-geometric-feedback-development-training/centered-five-geometric-feedback-development-training-canonical-01",
    "evidence/post-final-centered-five-signal-backdoor-sweep-training/centered-five-signal-backdoor-sweep-training-canonical-01",
    "evidence/e2e-e0/centered-five-fixed-runtime-equivalence-canonical-01",
    "evidence/e2e-e0-stress/centered-five-fixed-runtime-ood-stress-canonical-01",
    "evidence/e2e-e0-stress/centered-five-fixed-runtime-feedback-stress-canonical-01",
    "evidence/post-final-centered-five-geometric-safe-gate-ood",
    "evidence/centered-five-independent-baselines/centered-five-independent-baseline-gate-canonical-01",
    "evidence/post-final-centered-five-signal-backdoor-sweep-evaluation/centered-five-signal-backdoor-sweep-gate-canonical-01",
    "evidence/centered-five-validation",
    "evidence/centered-five-final",
    "evidence/post-final-centered-five-geometric-byzantine-weiszfeld/centered-five-geometric-byzantine-weiszfeld-pilot-01",
    "evidence/e2e-centered-five-trust-v3-local/centered-five-e1-e3-trust-v3-failure-campaign-03",
    "evidence/scenario3/scenario3-centered-five-geometric-median-fraud-proof-canonical-02",
    "evidence/scenario3/scenario3-centered-five-geometric-median-testnet-canonical-01",
    "evidence/centered-five-public-deployment",
    "evidence/centered-five-public",
    "evidence/centered-five-systems-closure/centered-five-systems-closure-canonical-01",
    "evidence/post-final-centered-five-trace-operations/centered-five-trace-operations-canonical-02",
    "evidence/post-final-centered-five-frl-state/centered-five-frl-state-diagnostic-canonical-01",
    "evidence/artifact-acceptance/$RunId"
)
foreach ($directory in $evidenceDirectories) {
    if (-not (Test-Path $directory)) { throw "Required artifact directory missing: $directory" }
    $destination = Join-Path $snapshot $directory
    Copy-DirectoryLongPath $directory $destination
}

foreach ($directory in @("deployments/centered-five-public", "metrics/centered_five_artifact")) {
    if (Test-Path $directory) {
        $destination = Join-Path $snapshot $directory
        Copy-DirectoryLongPath $directory $destination
    }
}
New-Item -ItemType Directory -Force -Path (Join-Path $snapshot "assets") | Out-Null
foreach ($asset in @("assets/centered_five_canonical_evidence.png", "assets/centered_five_canonical_evidence.pdf")) {
    if (Test-Path $asset) { Copy-Item -LiteralPath $asset -Destination (Join-Path $snapshot "assets") }
}

# The snapshot is built from an explicit allowlist and never copies the repository root.
if (Test-Path (Join-Path $snapshot ".env")) { throw "Safety check failed: .env entered artifact" }
$sourceCommit = (& git rev-parse HEAD).Trim()
$sourceDirty = @(& git status --porcelain)
$metadata = [ordered]@{
    schemaVersion = 1; runId = $RunId; createdAtUtc = (Get-Date).ToUniversalTime().ToString("o")
    sourceRepositoryCommit = $sourceCommit; sourceWorktreeDirtyPathCount = $sourceDirty.Count
    actorSeeds = 801..810; actorParameters = 21258; actionCoordinates = 5; jointAggregationParameters = 62732
    validationSeeds = 901..920; lockedFinalSeeds = 921..940
    claimScope = "End-to-end systems contribution with empirical, claim-bounded safety and Byzantine evidence."
    exclusions = @(".env", "node_modules", "caches", "transient logs", "private keys")
}
$metadata | ConvertTo-Json -Depth 8 | Set-Content (Join-Path $snapshot "ARTIFACT_METADATA.json") -Encoding utf8

& git -C $snapshot init --quiet
& git -C $snapshot config core.longpaths true
& git -C $snapshot config user.name "CHARON Artifact Builder"
& git -C $snapshot config user.email "artifact@charon.invalid"
& git -C $snapshot add --all
& git -C $snapshot commit --quiet -m "Freeze centered-five CHARON artifact $RunId"
if ($LASTEXITCODE -ne 0) { throw "Artifact snapshot commit failed" }
$artifactCommit = (& git -C $snapshot rev-parse HEAD).Trim()
if (@(& git -C $snapshot status --porcelain).Count) { throw "Artifact snapshot is not clean" }

& git -C $snapshot bundle create $bundle --all
if ($LASTEXITCODE -ne 0) { throw "Git bundle creation failed" }
& git -C $snapshot archive --format=zip --output=$zip HEAD
if ($LASTEXITCODE -ne 0) { throw "ZIP creation failed" }
$checksums = @($zip, $bundle) | ForEach-Object { [ordered]@{
    file = Split-Path -Leaf $_; bytes = (Get-Item $_).Length
    sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $_).Hash.ToLowerInvariant()
} }
$checksums | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $releaseRoot "$RunId-SHA256SUMS.json") -Encoding utf8
Set-Content (Join-Path $releaseRoot "$RunId-IMMUTABLE-COMMIT.txt") $artifactCommit -Encoding ascii
@"
Upload $RunId.zip to Zenodo or an institutional repository, publish/reserve the record, and record its DOI.
Artifact commit: $artifactCommit
DOI minting remains a repository-owner action because it requires account and publication authority.
"@ | Set-Content (Join-Path $releaseRoot "$RunId-DOI-HANDOFF.txt") -Encoding utf8

Write-Host "Centered-five artifact ZIP: $zip"
Write-Host "Immutable artifact commit: $artifactCommit"
Write-Host "Git bundle: $bundle"
