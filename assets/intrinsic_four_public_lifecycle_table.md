# Intrinsic-four public lifecycle table

Final frozen controller: actor seed 7031, 21,000 parameters, 4D intrinsic action.

| Path/provider | Status | Destination matched | Tx gas (M) | Lifecycle span (min) | Negative/lifecycle evidence |
|---|---:|---|---:|---:|---|
| Base → Ethereum Hyperlane | 5 | True | 3.337 | 2.27 | action reject, missed-DA slash, fee-retry |
| Arbitrum → Base Hyperlane | 5 | True | 3.342 | 8.33 | action reject, missed-DA slash, fee-retry |
| Base → Ethereum 2-of-3 attested | 5 | True | 1.719 | 4.03 | quorum reject |
