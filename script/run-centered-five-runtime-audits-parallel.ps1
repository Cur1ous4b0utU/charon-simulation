param(
    [switch]$Run,
    [switch]$Resume
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

# Some managed Windows shells expose both `Path` and `PATH`. Start-Process
# treats those as duplicate dictionary keys, so canonicalize the process-local
# environment before launching independent workers.
$processPath = [Environment]::GetEnvironmentVariable("Path", "Process")
[Environment]::SetEnvironmentVariable("PATH", $null, "Process")
[Environment]::SetEnvironmentVariable("Path", $processPath, "Process")

$projectRoot = Split-Path -Parent $PSScriptRoot
$runRoot = Join-Path $projectRoot ".run\centered-five-runtime-audits"
New-Item -ItemType Directory -Force -Path $runRoot | Out-Null

$fixedRunId = "centered-five-fixed-runtime-equivalence-canonical-01"
$fixedOutput = Join-Path $projectRoot "evidence\e2e-e0\$fixedRunId"
$fixedAudit = Join-Path $fixedOutput "audit.json"
$oodCalibration = Join-Path $projectRoot "evidence\post-final-centered-five-geometric-safe-gate-ood\centered-five-geometric-safe-gate-calibration-canonical-01\summary.json"
$oodEvaluation = Join-Path $projectRoot "evidence\post-final-centered-five-geometric-safe-gate-ood\centered-five-geometric-safe-gate-conformal-evaluation-canonical-01\summary.json"

$node = (Get-Command node -ErrorAction Stop).Source
$powershell = (Get-Command powershell -ErrorAction Stop).Source
$jobs = @()

function Start-AuditProcess {
    param(
        [string]$Name,
        [string]$Executable,
        [string[]]$Arguments
    )
    $stdout = Join-Path $runRoot "$Name.stdout.log"
    $stderr = Join-Path $runRoot "$Name.stderr.log"
    $process = Start-Process -FilePath $Executable -ArgumentList $Arguments -WorkingDirectory $projectRoot `
        -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
    $script:jobs += [pscustomobject]@{ Name=$Name; Process=$process; Stdout=$stdout; Stderr=$stderr }
    Write-Host "Started $Name (PID $($process.Id))"
}

if (-not $Run) {
    Write-Host "Centered-five runtime audit parallel preflight"
    & $node "script/audit_e0_fixed_actor_r2.js" `
        "--config" "configs/post-final-centered-five-fixed-runtime-equivalence-v1.json" `
        "--run-id" $fixedRunId
    if ($LASTEXITCODE -ne 0) { throw "Fixed-point preflight failed" }
    & $powershell -ExecutionPolicy Bypass -File "script/run-centered-five-geometric-safe-gate-ood.ps1" -Stage All
    if ($LASTEXITCODE -ne 0) { throw "Safe-gate/OOD preflight failed" }
    Write-Host "Parallel preflight passed. Add -Run to execute both independent branches."
    exit 0
}

if (Test-Path -LiteralPath $fixedAudit) {
    Write-Host "Fixed-point audit already complete; skipping"
} elseif (Test-Path -LiteralPath $fixedOutput) {
    throw "Incomplete fixed-point output exists and is non-resumable: $fixedOutput. Preserve/archive it and use a fresh run ID before retrying."
} else {
    Start-AuditProcess -Name "fixed-point" -Executable $node -Arguments @(
        "script/audit_e0_fixed_actor_r2.js",
        "--config", "configs/post-final-centered-five-fixed-runtime-equivalence-v1.json",
        "--run", "--run-id", $fixedRunId
    )
}

if (Test-Path -LiteralPath $oodEvaluation) {
    Write-Host "Safe-gate/OOD two-stage campaign already complete; skipping"
} else {
    $oodArgs = @(
        "-ExecutionPolicy", "Bypass", "-File", "script/run-centered-five-geometric-safe-gate-ood.ps1",
        "-Stage", "All", "-Run"
    )
    if ($Resume -or (Test-Path -LiteralPath $oodCalibration)) { $oodArgs += "-Resume" }
    Start-AuditProcess -Name "safe-gate-ood" -Executable $powershell -Arguments $oodArgs
}

while ($jobs.Count -gt 0) {
    Start-Sleep -Seconds 3
    $remaining = @()
    foreach ($job in $jobs) {
        if (-not $job.Process.HasExited) {
            $remaining += $job
            continue
        }
        $job.Process.WaitForExit()
        $job.Process.Refresh()
        $exitCode = $job.Process.ExitCode
        if ($exitCode -ne 0) {
            Write-Host "$($job.Name) failed; stderr tail:"
            if (Test-Path -LiteralPath $job.Stderr) { Get-Content -LiteralPath $job.Stderr -Tail 40 }
            Write-Host "stdout tail:"
            if (Test-Path -LiteralPath $job.Stdout) { Get-Content -LiteralPath $job.Stdout -Tail 40 }
            throw "$($job.Name) exited with code $exitCode"
        }
        Write-Host "$($job.Name) process complete"
    }
    $jobs = $remaining
}

if (-not (Test-Path -LiteralPath $fixedAudit)) { throw "Fixed-point audit did not produce $fixedAudit" }
if (-not (Test-Path -LiteralPath $oodEvaluation)) { throw "Safe-gate/OOD campaign did not produce $oodEvaluation" }
Write-Host "Centered-five fixed-point and two-stage safe-gate/OOD audits complete."
