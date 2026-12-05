# CHARON E1B Optimistic Fixed-Inference Protocol

Status: local arithmetic-verification profile, revision 1  
Prerequisite: E0 canonical fixed-point equivalence pass and E1A signed request-trace validation

## Decision

E1B revision 1 uses an optimistic inference trace instead of a monolithic model-inference SNARK.

The deployment actor contains 21,000 parameters and changes after federation. A circuit with a verifier tied to one constant actor would not verify the live system, while proving a dynamic actor requires binding every private parameter to the finalized model commitment. The optimistic design makes the dynamic model root public and permits a bounded fraud proof for one incorrect neuron or output activation.

This is an implementation decision, not a claim that optimistic verification is universally cheaper. The local profile must be measured before public-testnet deployment.

## Commitments

The E0 flat fixed model deterministically derives a neuron-block Merkle tree. Each of the 264 leaves commits:

```text
layerIndex
neuronIndex
inputSize
activation
bias
ordered input weights
```

The three layer-output vectors and final four-dimensional action are separately committed. A proposal binds:

```text
canonicalModelCommitment
modelNeuronRoot
canonicalInferenceHash
contextualInferenceHash
observationVectorHash
hiddenLayer1OutputHash
hiddenLayer2OutputHash
linearOutputHash
actionVectorHash
dataAvailabilityArtifactHash
```

The finalized-model lifecycle must authorize the pair `(canonicalModelCommitment, modelNeuronRoot)` before a proposal is accepted.

## Neuron fraud proof

A challenger supplies:

- layer and neuron indices;
- the complete committed input vector for that layer;
- the complete committed output vector for that layer;
- the selected neuron's fixed weights and bias;
- a Merkle proof from the neuron block to `modelNeuronRoot`.

The verifier first enforces the canonical layer dimensions `26->128->128->8`,
then checks all commitments and recomputes:

```text
z_j = round((bias_j * Q + sum_i input_i * weight_ij) / Q)
output_j = ReLU(z_j)  // hidden layers
output_j = z_j        // linear actor output
```

If the committed output coordinate differs, the proposal is fraudulent.

Providing the complete layer vectors is intentionally simple for revision 1. Their maximum width is 128. A later multiproof profile may reduce calldata without changing arithmetic semantics.

## Action fraud proof

The challenger supplies the committed eight-dimensional linear output and four-dimensional action. The verifier recomputes the canonical integer tanh of the first four mean coordinates. The stochastic log-standard-deviation coordinates are never used in deployment inference.

## Bonded lifecycle

1. An authorized model root is registered.
2. A proposer submits one statement with the required proposer bond.
3. During the challenge window, a challenger posts a challenger bond and calls a neuron or action challenge.
4. A successful challenge rejects the proposal and credits both bonds to the challenger.
5. A failed challenge credits the challenger bond to the proposer.
6. An unchallenged proposal can be finalized after the window; the proposer bond becomes withdrawable.
7. A contextual inference statement can be proposed only once.

The registry uses pull payments to avoid external calls during state transitions.

## Revision-1 limitations

Revision 1 verifies fixed-point neuron arithmetic and deterministic output activation. It does not yet close:

- data-availability enforcement or an objective unavailable-data challenge;
- worker inclusion/omission in the aggregation lifecycle;
- on-chain verification of the deterministic MAUT projection and policy-update gate;
- candidate-set routing and cross-chain execution.

Therefore a passing revision-1 contract test is called `E1B arithmetic fraud-verification evidence`, not complete E2E trust closure. E1B is complete only after DA and projection/gate bindings are integrated into the request trace.

## Local acceptance tests

- valid neuron claims cannot reject a proposal;
- an incorrect committed neuron output rejects the proposal;
- an incorrect action tanh output rejects the proposal;
- malformed model proofs and mismatched vector commitments revert;
- truncated or dimensionally invalid layer vectors revert;
- unauthorized model roots and replayed contextual statements are rejected;
- false challengers lose only their challenger bond;
- correct challengers receive both bonds through pull payment;
- proposals cannot finalize before the challenge window;
- rejected proposals cannot finalize;
- unchallenged proposals finalize exactly once.
