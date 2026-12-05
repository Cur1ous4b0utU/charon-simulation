# CHARON Protocol V2.8.9: geometric-median federation pilot

## Change from V2.8.7

V2.8.9 changes exactly one learning-system component: the server aggregates
the complete `actor || Q1_online || Q2_online` tensor with a ten-iteration
Weiszfeld geometric median instead of a coordinate median. The selected global
model is broadcast after every round. All SAC hyperparameters, the 30-worker
budget, 20 rounds, private replay, eight private Non-IID rounds, twelve
uniformly rotated shared-coverage rounds, workload, safety shield, checkpoint
selection and frozen evaluation gate are inherited unchanged from V2.8.7.

The change is authorized by the passed V2.8.8 same-local-model diagnostic. No
geometric-median parameter was tuned on V2.8.9 outcomes.

## Pilot and seed firewall

- Training/model seed: 311, paired V2.8.5 initialization seed: 241.
- Frozen environment seed: 321.
- Seeds 312--320 and 322--330 remain blocked until pilot review.
- Previously allocated development roles through seed 310 are retired.
- Validation seeds 61--80 and final seeds 41--60 remain locked.

The pilot uses the same predeclared requirements as V2.8.7: superiority to
tuned static ACHERON, non-inferiority to causal MPC and paired centralized
initialization, at least 60% witness-headroom capture, per-cell safeguards and
finite/non-collapsed behavior. A pilot pass authorizes review before an
ensemble; it does not directly authorize validation or publication claims.

The authoritative effective configuration is the inheritance merge of
`configs/protocol-v2.8.7-coverage-aware-federated-sac-development.json` and
`configs/protocol-v2.8.9-geometric-median-federated-sac-development.json`.
