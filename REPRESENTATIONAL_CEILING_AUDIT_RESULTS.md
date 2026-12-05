# CHARON Representational-Ceiling Audit Results

Status: development diagnostic only; not advancement or final-test evidence.  
Workload seeds: 21--40.  
Reserved validation seeds 61--80: untouched.  
Final-test seeds 41--60: untouched.

## Canonical evidence

- Counterfactual action audit: `evidence/representational-audit/counterfactual-action-ceiling-canonical-01`
- Coarse bounded-simplex audit: `evidence/representational-audit/weight-space-ceiling-coarse-canonical-01`
- Focused pre/post audit: `evidence/representational-audit/weight-space-phase-ceiling-canonical-01`

The coarse audit evaluated 827 vectors over 20 seeds, seven cells, and 1,000
requests per cell. Tuned ACHERON achieved mean reward 0.796177. The best global
static vector `[12,32,16,12,28]` achieved 0.797320, an absolute headroom of
0.001143 (approximately 0.14% relative). This headroom is only about 5% of the
mean V2.2 CHARON--ACHERON development deficit (0.022791). Static retuning cannot
explain or repair the V2.2 result.

## Focused post-shift decomposition

| Cell | Best selected vector role | Paired post-shift headroom | Normal 95% interval |
|---|---|---:|---:|
| nominal | global best | 0.001465 | [0.000451, 0.002480] |
| latency | latency/security cell best | 0.001700 | [0.000020, 0.003379] |
| capacity | capacity cell best | 0.002614 | [0.000738, 0.004490] |
| reliability | reliability cell best | 0.008305 | [0.005664, 0.010946] |
| cost | cost cell best | 0.002130 | [0.000440, 0.003820] |
| eligibility | eligibility cell best | 0.001819 | [-0.000026, 0.003664] |
| security | latency/security cell best | 0.001556 | [0.000078, 0.003033] |

The queue state is continuous across the pre/post boundary. Pre-shift
headrooms are small and their intervals cross zero. Reliability degradation
has the clearest state-dependent static opportunity; the other disturbance
cells offer modest post-shift headroom, and eligibility is inconclusive.

These intervals are descriptive normal-approximation intervals after vectors
were selected using the same development seeds. They are selection-biased and
must not be presented as independent confidence intervals or final evidence.

## Joint interpretation

The action audit found measurable local best-versus-hold opportunities, while
the full-horizon static audit found little global retuning headroom. Therefore:

1. the signed MAUT actions are not behaviorally inert;
2. tuned ACHERON is already close to the best static preference vector in this
   benchmark;
3. V2.2 failure is not fixed by changing initial weights;
4. the remaining question is whether centralized/local learning can exploit
   temporal opportunities and whether federation suppresses that learning;
5. a broad self-healing claim is not yet supported.

## Advancement decision

Do not unlock seeds 41--60 or 61--80. Run a common-workload, common-RNG
training-dynamics ablation with centralized DQN, independent local DQN,
FedAvg, and coordinate-median federation. Compare frozen policies on seeds
21--40 using cumulative post-shift regret as the primary diagnostic. Only if a
learnable centralized/local ceiling exists should another federated V2.3
controller be selected and trained.
