param(
    [ValidateSet("Acquisition", "Replay", "All")]
    [string]$Stage = "All",
    [switch]$Run,
    [switch]$Resume
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    $runArgs = @()
    if ($Run) { $runArgs += "--run" }
    if ($Resume) { $runArgs += "--resume" }

    if ($Stage -in @("Acquisition", "All")) {
        Write-Host "=== Phase 7: independent public trace acquisition/checkpoint validation ==="
        $acquisitionArgs = @($runArgs)
        if ($Resume) { $acquisitionArgs += "--quiet-pages" }
        & node script/collect_review_phase7_external_traces.js @acquisitionArgs
        if ($LASTEXITCODE -ne 0) { throw "Phase-7 external trace acquisition failed" }
    }

    if ($Stage -in @("Replay", "All")) {
        Write-Host "=== Phase 7: frozen-policy temporal replay and telemetry perturbations ==="
        & node script/evaluate_review_phase7_external_trace_replay.js @runArgs
        if ($LASTEXITCODE -ne 0) { throw "Phase-7 external trace replay failed" }
    }
} finally {
    Pop-Location
}
