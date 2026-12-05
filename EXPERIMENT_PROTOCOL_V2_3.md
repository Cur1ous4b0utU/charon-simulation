# CHARON Protocol V2.3.1: Federated Soft Actor-Critic

Status: training-only development candidate. This protocol does not authorize
validation seeds 61--80 or final seeds 41--60.

V2.3 replaces only the discrete MAUT-weight controller. Routing, reward
components, the 15-dimensional causal state, immutable workloads, and the
V2.1 curriculum remain unchanged. V2.0--V2.2 evidence is immutable.

## Continuous action

The actor emits a four-dimensional diagonal Gaussian. A neutral-centred,
sequential bounded stick-breaking bijection maps the reparameterized sample into five MAUT
weights satisfying `12 <= w_i <= 38` and `sum(w)=100` by construction. The
triangular log-Jacobian is included in the transformed SAC log probability.
The conditional centring maps the zero latent vector exactly to
`[20,20,20,20,20]`, avoiding objective-order bias at initialization.
Naive post-hoc projection of a five-dimensional Gaussian is forbidden because
it is many-to-one and invalidates the standard transformed-density objective.

At evaluation the latent Gaussian mean is used deterministically. During
training reparameterized samples are used.

## Rate limit

The feasible actor target is not installed abruptly. The controller applies a
convex interpolation with beta 0.35 and an L-infinity cap of four weight points
per decision. A convex combination of two feasible bounded-simplex vectors is
feasible, so no second projection is required.

## Decision timing

One controller decision covers ten routed requests and activates after one
request. Replay stores one semi-MDP transition per complete affected interval;
the reward is the mean realized reward over that interval. Discounting is
`gamma_request^10`. The continuous oracle uses the same activation delay,
smoothing, causal telemetry, and independently evolving queue.

## Federated model

Each worker trains a local SAC actor and twin online critics. Federation
aggregates all 16,842 online parameters coordinate-wise. Target critics are
never aggregated independently; they are synchronized/Polyak-updated from the
restored online critics. Replay buffers and optimizer states remain local.

## Governance

- Training: seeds 1--20 only.
- Development: seeds 21--40, only after the training bundle is frozen.
- Validation: seeds 61--80 remain locked.
- Final test: seeds 41--60 remain locked.
- No circuit, proving-key, contract, deployment, or testnet rebuild is allowed
  until the architecture beats tuned ACHERON and the causal top-3 rule selector
  at the predeclared development gate.
