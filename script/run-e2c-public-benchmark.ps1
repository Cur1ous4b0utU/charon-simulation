param(
    [string]$BenchmarkId = "e2c-public-benchmark-canonical-01",
    [ValidateRange(3, 30)][int]$Trials = 10,
    [ValidateRange(600, 7200)][int]$TimeoutSeconds = 2400,
    [switch]$Run
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$safeId = $BenchmarkId -replace '[^a-zA-Z0-9_-]', '_'
$benchmarkDir = Join-Path $root "evidence\e2c-benchmark\$safeId"
$manifestFile = Join-Path $benchmarkDir "benchmark-manifest.json"
$estimatedMinutes = $Trials * 14

Write-Host "CHARON public-testnet E2C benchmark plan"
Write-Host "  Benchmark:    $safeId"
Write-Host "  Trials:       $Trials sequential independent lifecycle runs"
Write-Host "  Networks:     Base Sepolia -> Ethereum Sepolia"
Write-Host "  Finality:     2-of-3 reporter quorum; 12 destination confirmations"
Write-Host "  Estimate:     approximately $estimatedMinutes minutes (network-dependent)"
Write-Host "  Safety:       sequential execution avoids signer nonce collisions; each trial is resumable"
Write-Host "  Claim scope:  public-testnet lifecycle latency/gas and success rate; not throughput"
if (-not $Run) {
    Write-Host "Preflight complete. No transaction was sent (add -Run)."
    exit 0
}

if (-not (Test-Path -LiteralPath $benchmarkDir)) {
    New-Item -ItemType Directory -Force -Path $benchmarkDir | Out-Null
}
$records = @()
if (Test-Path -LiteralPath $manifestFile) {
    $existing = Get-Content -Raw -LiteralPath $manifestFile | ConvertFrom-Json
    if ($existing.requestedTrials -ne $Trials) {
        throw "Existing benchmark requestedTrials=$($existing.requestedTrials), not $Trials."
    }
    $records = @($existing.trials)
}

function Save-Manifest([string]$status) {
    $manifest = [ordered]@{
        schemaVersion = 1
        benchmarkId = $safeId
        status = $status
        requestedTrials = $Trials
        completedTrials = @($records | Where-Object status -eq "PASS").Count
        updatedAtUtc = [DateTime]::UtcNow.ToString("o")
        execution = "sequential"
        independentUnit = "complete public-testnet lifecycle trial"
        warning = "Includes the optimistic inference challenge window and confirmation policy. Not a throughput benchmark or a source-chain light-client proof."
        trials = @($records)
    }
    [IO.File]::WriteAllText($manifestFile,
        ($manifest | ConvertTo-Json -Depth 8) + [Environment]::NewLine,
        [Text.UTF8Encoding]::new($false))
}

for ($trial = 1; $trial -le $Trials; $trial++) {
    $trialRunId = "{0}-trial-{1:D2}" -f $safeId, $trial
    $trialDir = Join-Path $root "evidence\e2c-public\$trialRunId"
    $evidenceFile = Join-Path $trialDir "evidence.json"
    $record = @($records | Where-Object trial -eq $trial | Select-Object -First 1)
    if ($record.Count -gt 0 -and $record[0].status -eq "PASS" -and (Test-Path -LiteralPath $evidenceFile)) {
        Write-Host "=== Trial $trial/$Trials already complete: $trialRunId ==="
        continue
    }
    $records = @($records | Where-Object trial -ne $trial)
    $records += [pscustomobject]@{ trial = $trial; runId = $trialRunId; status = "RUNNING";
        startedAtUtc = [DateTime]::UtcNow.ToString("o"); completedAtUtc = $null }
    Save-Manifest "RUNNING"
    Write-Host "=== Trial $trial/${Trials}: $trialRunId ==="

    if (Test-Path -LiteralPath $trialDir) {
        & node "script/resume_e2c_attested_evidence.js" --send --run-id $trialRunId --timeout-seconds $TimeoutSeconds
    } else {
        & node "script/collect_e2c_attested_evidence.js" --send --run-id $trialRunId --timeout-seconds $TimeoutSeconds
        if ($LASTEXITCODE -ne 0 -and (Test-Path -LiteralPath (Join-Path $trialDir "checkpoint.json"))) {
            $partial = Get-Content -Raw -LiteralPath (Join-Path $trialDir "checkpoint.json") | ConvertFrom-Json
            if (@($partial.transactions | Where-Object operation -eq "propose_inference").Count -eq 1) {
                Write-Host "Fresh collector interrupted after proposal; resuming checkpointed trial..."
                & node "script/resume_e2c_attested_evidence.js" --send --run-id $trialRunId --timeout-seconds $TimeoutSeconds
            }
        }
    }
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $evidenceFile)) {
        $records = @($records | Where-Object trial -ne $trial)
        $records += [pscustomobject]@{ trial = $trial; runId = $trialRunId; status = "INTERRUPTED";
            startedAtUtc = $null; completedAtUtc = [DateTime]::UtcNow.ToString("o") }
        Save-Manifest "INTERRUPTED"
        throw "Trial $trial interrupted. Rerun this same benchmark command to resume."
    }
    $evidence = Get-Content -Raw -LiteralPath $evidenceFile | ConvertFrom-Json
    if ($evidence.status -ne "E2C_PUBLIC_VERTICAL_SLICE_PASS") {
        throw "Trial $trial produced non-PASS evidence: $($evidence.status)"
    }
    $records = @($records | Where-Object trial -ne $trial)
    $records += [pscustomobject]@{ trial = $trial; runId = $trialRunId; status = "PASS";
        startedAtUtc = $null; completedAtUtc = [DateTime]::UtcNow.ToString("o") }
    Save-Manifest "RUNNING"
}

Save-Manifest "COMPLETE"
& node "script/summarize_e2c_public_benchmark.js" --benchmark-id $safeId
if ($LASTEXITCODE -ne 0) { throw "E2C benchmark summary failed." }
Write-Host "E2C public-testnet benchmark complete: $benchmarkDir"
