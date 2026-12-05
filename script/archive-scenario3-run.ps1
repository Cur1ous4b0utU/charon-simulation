param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[A-Za-z0-9._-]+$')]
    [string]$RunId,
    [string]$Label = "superseded"
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$source = Join-Path $projectRoot "evidence\scenario3\$RunId"
if (-not (Test-Path -LiteralPath $source -PathType Container)) { throw "Scenario 3 run not found: $source" }
$checkpoint = Join-Path $source "scenario3_checkpoint.json"
if (-not (Test-Path -LiteralPath $checkpoint)) { throw "Missing Scenario 3 checkpoint: $checkpoint" }
$state = Get-Content -LiteralPath $checkpoint -Raw | ConvertFrom-Json
if ($state.status -ne "COMPLETE" -or [int]$state.completed -ne [int]$state.expected) {
    throw "Refusing to archive incomplete run: status=$($state.status), completed=$($state.completed)/$($state.expected)"
}

$safeLabel = $Label -replace '[^a-zA-Z0-9_-]', '-'
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$archiveDir = Join-Path $projectRoot "archive\scenario3-$RunId-$safeLabel-$timestamp"
if (Test-Path -LiteralPath $archiveDir) { throw "Archive destination already exists: $archiveDir" }
New-Item -ItemType Directory -Path $archiveDir | Out-Null

$files = @(Get-ChildItem -LiteralPath $source -Recurse -File)
$inventory = @($files | ForEach-Object {
    [pscustomobject]@{
        relativePath = $_.FullName.Substring($source.Length + 1).Replace('\', '/')
        bytes = $_.Length
        sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash.ToLowerInvariant()
    }
})
$inventory | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $archiveDir "inventory.json") -Encoding utf8
Move-Item -LiteralPath $source -Destination (Join-Path $archiveDir $RunId)
Write-Host "Archived complete Scenario 3 run ($($files.Count) files) to:"
Write-Host "  $archiveDir"
