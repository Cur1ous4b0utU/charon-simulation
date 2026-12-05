# CHARON Experiment Protocol V2.2 Amendment

Status: **Gate B1 controller redesign and development reevaluation**  
Protocol version: `2.2.0-pre-final-lock`  
Parent protocol: `EXPERIMENT_PROTOCOL_V2_1.md`

V2.0 and V2.1 remain immutable negative development evidence. Seeds 41--60 and
all load sweeps remain blocked. V2.2 does not change the 15-dimensional state,
MAUT objectives, training/development seed roles, causal telemetry contract,
independent disturbance cells, recovery definition, or two-way clustered
analysis.

## 1. Controller action space

The controller has eleven actions: increase or decrease each of the five MAUT
coordinates and hold. Signed updates use the same delta of 2 and bounded-simplex
projection as earlier versions. Actions whose projection would leave the
current vector unchanged are masked from exploration, greedy selection, and
the bootstrapped next-state target. Hold is always feasible.

The network remains Dense(15,64)-Dense(64,64), but the output expands from 5 to
11. The trainable parameter count is 5,899. Merkle depth 13 remains sufficient
for 8,192 leaves. V2.2 model evidence cannot be mixed with the 5,509-coordinate
V2/V2.1 proof artifacts; robust-aggregation circuit evidence must be regenerated
after controller advancement.

## 2. Delayed credit assignment

At a decision made at request `t` with activation delay `d`, the transition
reward contains only realized rewards from requests `t+d` onward. Pre-activation
requests are excluded rather than attributed to the pending action. The next
state and its feasible-action mask are recorded at the following decision.

## 3. Curriculum and diagnostics

The block-balanced, independent, randomized curriculum is retained with a new
domain-separated V2.2 RNG label. Regime labels remain absent from observations.
Diagnostics additionally distinguish increase, decrease, hold, masked-action
count, signed boundary saturation, response direction, action entropy, relay
churn, and regime JSD.

## 4. Advancement

Recovery rate alone cannot support advancement. Gate B2 requires concordant
improvement in paired reward, post-shift regret, right-censored recovery/RMRT,
action response, and boundary saturation. Final seeds and load sweep remain
locked unless an explicit advancement record and hash-bound final manifest are
created.

