# Revision-plan traceability for the V2.9.4 manuscript

Date: 2026-08-02

This table maps the original revision plan to the final SAC/geometric-median
implementation. A requirement is marked implemented only when manuscript text,
source, and canonical evidence agree.

| Revision cluster | Manuscript location | Current status |
|---|---|---|
| Scope reset to relay-selection/control layer | Abstract; Sections I and III; Table II | Implemented. Validity, finality, ordering, execution, liquidity, and rollback remain substrate duties. |
| Acheron predecessor and novelty boundary | Sections I-II; Table I | Implemented. Inherited MAUT/market and new control/proof components are separated. |
| Replace mismatched DQN action space | Sections I, II-B, IV | Implemented with continuous SAC and a formal four-to-five residual mapping. |
| Exact state and normalization | Section IV-B | Implemented: 26-D observed state with ten telemetry, eight announced context, two budget, progress, and five current-weight features. |
| Simplex, no-op, rate limit, and fallback | Section IV-C-D; Eqs. (3)-(6); Algorithm 1 | Implemented: weights in `[12,38]`, total 100, at most four points/coordinate/epoch; veto holds current weights. |
| DAO removal from routine operation | Abstract; Figure 1; Sections IV and IX | Implemented. DAO is bootstrap/emergency only; MPC/teacher are not runtime action sources. |
| Reward and SAC training target | Section IV-E; Eqs. (7)-(8) | Implemented from final configs/source: constrained utility, movement penalty, reward scale, twin-Q target, entropy tuning, optimizer settings. |
| Training assistance boundary | Sections II-B, IV-E, V-A | Implemented. Behavior cloning and DAgger are training-only and absent from frozen evaluation. |
| Full-tensor Byzantine-aware federation | Section V | Implemented: 30 workers, 20 rounds, geometric median over 62,218 actor/Q1/Q2 online parameters. |
| Robustness claim limited to evaluated attacks | Sections III-B, V, VI, VIII-F, X | Implemented for 9/30 feedback-aware sign flip, model replacement, and ALIE. No universal theorem or 15/30 claim. |
| Proof statement matches runtime aggregation | Sections VI-A and VIII-C; Table IV | Implemented as four fixed-point Weiszfeld transition circuits. Historical DQN coordinate-median proof is removed from the paper. |
| Proof-of-aggregation vs proof-of-training | Sections VI-A and IX | Implemented. The paper explicitly excludes local-data honesty, float64 equivalence, and monolithic training proof. |
| Full DA/KZG vs prototype branch | Sections III-B, VI-A, VII, IX-X | Scope-reduction branch retained: DA and honest challenger are assumptions; omission resistance is future work. |
| Exact authenticated telemetry statement | Section VI-B and Scenario 2 | Partially implemented: URL/method/predicate/context/signature/freshness/replay are tested. Block hash, reorg policy, provider quorum, and common-mode failures remain limitations. |
| Remove VDF physical-latency and integrated-SNARK claims | Abstract; Sections VI, IX, X | Implemented. Neither VDF nor a combined VDF/zkTLS/SAC proof appears as a final architectural claim. |
| Fair LayerZero/zkBridge comparison | Sections I-II, VII-B, VIII-A, IX-C | Implemented. Values are secondary routing simulation abstractions, not production protocol measurements. |
| Locked multi-seed routing evidence | Sections VII-B-C and VIII-A | Implemented: five frozen actors crossed with one-time final seeds 41--60 and six workload cells; two-way bootstrap. |
| Delayed DAO and causal optimizer comparators | Sections VII-B-C and VIII-A | Implemented with shared telemetry, activation timing, action envelope, and outcome draws. |
| Dual-loop ablation | Sections VII-A and VIII-D; Figure 5 | Implemented as a paired discrete-event sensitivity; aggregation delay and throughput are explicitly synthetic. |
| Training dynamics vs final performance separation | Sections VII-A and VIII-E-F | Implemented. Scenario 5 is diagnostic; Scenario 6 is locked-final robustness. |
| Hardware/proof profiling | Sections VII-D and VIII-C | Implemented with 30 measured proofs/type, constraints, time, local gas, and Base Sepolia receipts. |
| Public-testnet evidence | Section VIII-C | Implemented: 12/12 challenge-resolution chains, 25 receipts, five deployments, and registry address. |
| Privacy correction | Sections III-B, VII, X | Implemented. Raw-data locality is not presented as strict privacy. |
| Reproducibility package | Section XI | Implemented locally with configs, lockfiles, circuits, keys, receipts, manifests, hashes, and canonical plot scripts. Public DOI remains an author action. |

## Deliberately not claimed as resolved

- Production DA/KZG, canonical client completeness, and omission challenge.
- Exact equivalence between JavaScript float64 aggregation and fixed-point proof
  execution.
- Proof that local SAC training data or objectives are honest.
- Endpoint quorum, block-hash/reorg handling, or common-mode endpoint failure.
- Sybil enrollment, backdoor attacks, adaptive collusion, or universal
  Byzantine convergence.
- Differential privacy or secure aggregation.
- Production LayerZero/zkBridge lifecycle performance.
- Physical/geographic latency or production-chain throughput.
- An immutable public artifact DOI; the manuscript contains a placeholder.
