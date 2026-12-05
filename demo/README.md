# CHARON Control Room demo

An offline-first visualization of the CHARON controller path with an optional
real transaction lifecycle. The controller scenarios are deterministic replay
fixtures and are not a replacement for canonical evaluation evidence.

## Run locally

From the repository root:

```powershell
node charon-simulation/demo/server.js
```

Open <http://127.0.0.1:4173>. Keep the terminal open while using the demo.

The server automatically:

1. starts a local Hardhat JSON-RPC chain when port 8545 is not already serving one;
2. deploys the demo-only `CharonDemoLifecycle` contract; and
3. enables the `Local · actual tx` mode in the dashboard.

The local submit button writes three real contract transactions:

```text
submitRoute -> finalizeRoute -> acknowledgeRoute
```

Their transaction hashes, blocks, gas usage, contract address and final stored
status are shown in the dashboard.

If the generated demo contract artifact is missing, rebuild only that contract
with the repository's installed Solidity compiler:

```powershell
cd charon-simulation
node demo/compile-contract.js
```

## Optional public-testnet mode

Copy `demo/.env.demo.example` to `demo/.env.demo` and set a testnet RPC plus a
funded demo-wallet private key. Never commit `demo/.env.demo`.

Deploy the isolated lifecycle contract:

```powershell
cd charon-simulation
node demo/deploy-public.js
```

Copy the printed address into `CHARON_TESTNET_DEMO_CONTRACT` in
`demo/.env.demo`, restart the server, then select `Public testnet` in the UI.
The signer remains in the Node.js backend and is never sent to browser code.

## Scope

The transaction contract is intentionally isolated from the canonical CHARON
protocol and evidence. It demonstrates binding a selected provider and feasible
MAUT weights to an auditable propose/finalize/acknowledge lifecycle. It does not
claim to replace a production bridge, canonical verifier, or public deployment.
