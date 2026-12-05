# CHARON GitHub snapshot

This branch contains the current simulator, controller and contract code, tests,
demo, experiment configurations, reproduction instructions, paper figures, and
selected experimental records. Start with [REPRODUCE.md](REPRODUCE.md), the
[canonical experimental ledger](CANONICAL_EXPERIMENTAL_LEDGER.md), and
[the current reporting assets](assets/current/).

The evidence in Git includes summary tables, paired contrasts, eligible
per-cell results, and selected frozen actors. It is not a complete copy of the
local experiment store. Large raw traces, intermediate checkpoints, private
credentials, dependencies, build outputs, and duplicate archives remain local.
An artifact checksum manifest may list files not present in this snapshot.

For local Hardhat signing, configure `PRIVATE_KEY_SC1` and `PRIVATE_KEY_DC1`
(or the existing `PRIVATE_KEY` for the destination) in your own untracked
`.env`. The challenger and relay scratch script also take their respective
signing keys from the environment. Never reuse keys from Git history.
