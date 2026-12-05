param(
    [switch]$Run,
    [string]$RunId = "intrinsic-four-weiszfeld-iteration-sensitivity-02"
)

$ErrorActionPreference = "Stop"
$arguments = @(
    "script/audit_review_a4_weiszfeld_convergence.js",
    "--config", "configs/review-a4-weiszfeld-convergence-v1.json",
    "--run-id", $RunId
)
if ($Run) { $arguments += "--run" }
node @arguments
if ($LASTEXITCODE -ne 0) { throw "A4 Weiszfeld convergence diagnostic failed" }
