# CHARON Experiment Protocol V2.1 Amendment

Status: **Gate B1 training/reevaluation**  
Protocol version: `2.1.0-pre-final-lock`  
Parent protocol: `EXPERIMENT_PROTOCOL_V2.md`

This amendment is motivated by the retained negative V2.0 development evidence
in `DEVELOPMENT_NEGATIVE_EVIDENCE_V2_0.md`. All unchanged provisions of V2.0
remain normative, including the 15-dimensional state, five MAUT actions,
5,509-parameter DQN, 20x20 crossed design, causal oracle, and seed firewall.

## 1. Gate B split

Gate B1 covers training and development reevaluation only. Gate B2 is a formal
advancement review. Load sweep and final-test seeds 41--60 remain blocked in
both stages until B2 records an explicit advance decision and Gate C creates a
hash-bound final lock manifest.

## 2. Training curriculum

Canonical Scenario 5 V2.1 has three 900-request training blocks. Every block
contains each of six independent disturbances exactly once, in a randomized
order, and every disturbance is followed by a nominal/recovery episode:

- latency;
- capacity/load;
- reliability;
- cost;
- eligibility or observability loss;
- simulated security/trust-score degradation.

Within training seeds 1--20, relay targets, disturbance order, onset, duration,
and severity are randomized. Training uses domain-separated RNG streams that
do not share seed strings or random draws with development/final workload
generation. Severity ranges overlap the problem domain but do not reproduce
the exact fixed development cells.

`regime_label` is logged for diagnostics and is never appended to the DQN
observation. The controller input remains the registered 15D state.

## 3. Required action-response diagnostics

Scenario 5 V2.1 records decision-level action and weight trajectories plus
derived diagnostics for action distribution, action entropy, boundary
saturation, response delay to the registered regime-relevant objective, relay
churn, and pairwise Jensen--Shannon divergence between regime action
distributions. These are diagnostic endpoints, not additional DQN inputs.

Recovery rate alone cannot support a self-healing claim. Advancement requires
concordant post-shift regret, right-censored recovery/RMRT, action-response and
boundary-saturation evidence.

## 4. Output and change control

V2.1 uses `_v21` filenames and new run directories. V2.0 evidence is immutable
negative development evidence. Any algorithmic change after V2.1 development
reevaluation requires another protocol version; seeds 41--60 remain untouched.
