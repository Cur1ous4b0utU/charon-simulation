# CHARON V2.2 Training-Dynamics Ablation Results

Status: negative development diagnostic; not final or advancement evidence.  
Training seeds: 1--20. Development workload seeds: 21--40.  
Reserved validation seeds 61--80 and final-test seeds 41--60 remain untouched.

## Completeness

All four topology arms contain 20 completed training checkpoints at round 200
and step 2,700. Frozen evaluation contains 20 completed workload seeds and
seven cells per topology. The independent-local arm contains all 600 frozen
worker policies; worker outcomes were averaged within their source training
seed before inference. The analysis used 10,000 deterministic paired two-way
cluster-bootstrap repetitions.

## Primary endpoint

Values below are cumulative post-shift return differences versus tuned
ACHERON, averaged over the six disturbed cells. Positive values favor the
learned controller.

| Topology | Mean delta | 95% cluster-bootstrap interval | Positive disturbed cells |
|---|---:|---:|---:|
| centralized | -13.842 | [-18.576, -9.403] | 0/6 |
| independent local | -11.841 | [-13.624, -10.169] | 0/6 |
| FedAvg federated | -12.653 | [-16.257, -9.131] | 0/6 |
| coordinate-median federated | -12.483 | [-16.079, -9.100] | 0/6 |

Every topology failed the predeclared broad-learnability gate. Independent
local was least negative overall but remained significantly below ACHERON in
every disturbance cell. Reliability degradation was the hardest cell for all
four topologies.

## Action-response diagnostics

| Topology | Mean action entropy (nats) | Mean boundary saturation | Mean regime JSD |
|---|---:|---:|---:|
| centralized | 1.856 | 0.594 | 0.1689 |
| independent local | 2.246 | 0.597 | 0.0239 |
| FedAvg federated | 2.048 | 0.449 | 0.0892 |
| coordinate-median federated | 2.041 | 0.444 | 0.0949 |

The maximum entropy for 11 actions is ln(11)=2.398. Independent-local actions
were therefore close to diffuse and showed almost no regime separation.
Centralized training produced more regime-dependent actions, but high boundary
saturation did not translate into routing improvement. `hold` was the most
frequent action in all four arms, accounting for only 13.2--15.3% of decisions;
no arm learned a strongly dominant safe fallback.

## Interpretation and decision

The result does not isolate federation as the primary failure: centralized
and independent-local learning also fail against the tuned static baseline.
Together with the representational audits, the evidence shows that:

1. tuned ACHERON is already close to the best static MAUT vector;
2. signed weight actions have measurable local counterfactual value;
3. 270 controller decisions per client and the current DQN training procedure
   do not learn to realize that value out of sample;
4. coordinate median is not uniquely responsible for the failure;
5. the broad V2.2 self-healing claim is unsupported.

This is a statement about the declared V2.2 architecture and training budget,
not proof that the observation/action interface is unlearnable under every
algorithm or data budget.

Do not unlock reserved validation or final-test seeds. A strong-claim path
requires a predeclared V2.3 redesign on training seeds only, followed by a new
development gate. The defensible redesign candidates are longer multi-episode
training, tuned-ACHERON residual initialization, a confidence-gated hold
fallback, and/or a relay-aware action/state representation. Results from
V2.0--V2.2 must remain archived as negative development evidence.
