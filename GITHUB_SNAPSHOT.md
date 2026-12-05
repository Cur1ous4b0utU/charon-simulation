# CHARON GitHub snapshot

This branch contains the current simulator, controller and contract code, tests,
demo, experiment configurations, reproduction instructions, paper figures, and
selected experimental records. Start with [REPRODUCE.md](REPRODUCE.md), the
[canonical experimental ledger](CANONICAL_EXPERIMENTAL_LEDGER.md), and
[the current reporting assets](assets/current/).

The evidence in Git includes summary tables, paired contrasts, eligible
per-cell results, and selected frozen actors. The remaining raw evidence is
available separately as a GitHub Release; see the [download and verification
instructions](README.md#download-the-raw-experimental-evidence). Local
credentials, ignored logs, dependencies, and build outputs are not part of that
release. An artifact checksum manifest may list files not tracked in Git.

For local Hardhat signing, configure `PRIVATE_KEY_SC1` and `PRIVATE_KEY_DC1`
(or the existing `PRIVATE_KEY` for the destination) in your own untracked
`.env`. The challenger and relay scratch script also take their respective
signing keys from the environment. Never reuse keys from Git history.
