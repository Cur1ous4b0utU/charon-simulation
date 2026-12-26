# CHARON

This repository contains the CHARON relay-routing simulator, controller and
smart contracts, experiment configurations, and reporting scripts. Start with
[REPRODUCE.md](REPRODUCE.md) for the experiment commands,
[revision-results](revision-results/README.md) for the latest results, or the
[demo](demo/README.md) to try the system locally.

## Measured data

| Data | Location |
| --- | --- |
| Provider trace: 7,624 Hyperlane and LayerZero messages on six paths, 1 to 5 August 2026 (UTC, end exclusive) | [`canonical-records.jsonl`](evidence/review-phase7-external-trace-replay/public-provider-traces-20260801-20260805-v1/canonical-records.jsonl), also as CSV |
| Replay of the routing policies on that trace | [`intrinsic-four-external-trace-replay-heldout-r3-01`](evidence/review-phase7-external-trace-replay/intrinsic-four-external-trace-replay-heldout-r3-01/) |
| Bridge quotes for 72 requests, 26 December 2026 | [`experiments/bridge_snapshot`](experiments/bridge_snapshot/) |

## Download the raw experimental evidence

The [raw-evidence GitHub Release](https://github.com/Cur1ous4b0utU/charon-simulation/releases/tag/charon-raw-evidence-c353715)
supplements the results already tracked in Git. It is tied to the code snapshot
`c353715` and contains 18,788 files in 10 independent `.tar.gz` archives
(3.79 GiB to download, 11.60 GiB after extraction).

1. On the Release page under **Assets**, download `MANIFEST.json`,
   `SHA256SUMS.txt`, and all 10 archives named
   `charon-raw-evidence-c353715-part-01.tar.gz` through
   `charon-raw-evidence-c353715-part-10.tar.gz`. Save them in
   `release/raw-evidence-c353715/` under the repository root. Allow about
   16 GiB of free space if keeping both the archives and extracted files.
2. From the repository root, run the PowerShell block below. It checks that
   the checksum list contains exactly the expected 10 archives and verifies
   every SHA-256 before extracting anything. If verification fails, download
   the affected file again and rerun the block.

   ```powershell
   $downloadDir = Join-Path $PWD 'release/raw-evidence-c353715'
   $expectedNames = 1..10 | ForEach-Object {
       'charon-raw-evidence-c353715-part-{0:D2}.tar.gz' -f $_
   }
   $checksums = @{}
   foreach ($line in Get-Content -LiteralPath (Join-Path $downloadDir 'SHA256SUMS.txt') -ErrorAction Stop) {
       if ($line -notmatch '^([0-9a-f]{64})\s+(\S+)$') { throw 'Invalid checksum line' }
       $hash = $Matches[1]
       $name = $Matches[2]
       if ($name -notin $expectedNames -or $checksums.ContainsKey($name)) {
           throw "Unexpected or duplicate archive: $name"
       }
       $checksums[$name] = $hash
   }
   if ($checksums.Count -ne 10) { throw 'Expected exactly 10 checksums' }

   foreach ($name in $expectedNames) {
       $archive = Join-Path $downloadDir $name
       $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $archive -ErrorAction Stop).Hash
       if ($actual -ne $checksums[$name]) { throw "SHA-256 mismatch: $name" }
   }
   Write-Output 'Verified SHA-256 for all 10 archives.'

   foreach ($name in $expectedNames) {
       $archive = Join-Path $downloadDir $name
       tar -xzf $archive
       if ($LASTEXITCODE -ne 0) { throw "Extraction failed: $name" }
   }
   ```

Each archive restores its own paths under `evidence/`; do not concatenate the
parts. Extract into a fresh checkout if you have local experiment files at the
same paths, since `tar` can overwrite them. On Linux, you can also run
`sha256sum --strict --check SHA256SUMS.txt` in the download directory, then
extract each verified archive with `tar -xzf` from the repository root.
