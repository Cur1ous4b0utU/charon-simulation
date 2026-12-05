# V2.7.0 Gate 0 canonical-01: superseded development evidence

The immutable output directory `evidence/v27-gate0/v27-gate0-canonical-01`
reported all three Gate 0 checks as passing. During the advancement review,
the shared optimizer was found to initialize its best record with the current
weights but not actually evaluate that exact, possibly off-grid vector. It
therefore forced a grid target even when holding could have been better.

The output is retained as historical development evidence and must not be used
to authorize residual SAC or support a publication claim. V2.7.1 corrects the
issue by inserting the exact current vector into every causal, governance, and
expected-witness candidate set. A fresh run ID and frozen Gate 0 rerun are
required. Validation seeds 61--80 and final seeds 41--60 remain untouched.

Recorded V2.7.0 result (superseded):

- witness minus static: 0.026944, paired bootstrap 95% [0.023787, 0.030322];
- causal MPC minus static: 0.019271;
- causal MPC minus periodic DAO at delay five: 0.031497;
- causal MPC minus event DAO at delay five: 0.030904;
- decision printed by the old implementation: `ADVANCE_TO_RESIDUAL_SAC_DEVELOPMENT`.

These values remain useful for debugging only.
