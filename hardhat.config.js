require("@nomicfoundation/hardhat-toolbox");
require('dotenv').config();

const { BASE_SEPOLIA_RPC_URL, MY_PRIVATE_KEY, ETHEREUM_SEPOLIA_RPC_URL } = process.env;

function configuredAccounts(key) {
  return key ? [`0x${key.replace(/^0x/i, '')}`] : [];
}

if (!BASE_SEPOLIA_RPC_URL) {
  throw new Error('Missing BASE_SEPOLIA_RPC_URL in .env');
}

// ============================================================
// PORT MAP: Maps relay chain names to local Hardhat node ports
// ============================================================
const RELAY_PORTS = {
  relayChain1:  8545,
  relayChain2:  8546,
  relayChain3:  8547,
  relayChain4:  8553,
  relayChain5:  8554,
  relayChain6:  8566,
  relayChain7:  8567,
  relayChain8:  8568,
  relayChain9:  8569,
  relayChain10: 8570
};

const RELAY_KEYS = [
  process.env.RELAYER_KEY_ON_RC1,
  process.env.RELAYER_KEY_ON_RC2,
  process.env.RELAYER_KEY_ON_RC3,
  process.env.RELAYER_KEY_ON_RC4,
  process.env.RELAYER_KEY_ON_RC5,
  process.env.RELAYER_KEY_ON_RC6,
  process.env.RELAYER_KEY_ON_RC7,
  process.env.RELAYER_KEY_ON_RC8,
  process.env.RELAYER_KEY_ON_RC9,
  process.env.RELAYER_KEY_ON_RC10
];

// Build relay chain network configs dynamically
const relayNetworks = {};
Object.entries(RELAY_PORTS).forEach(([name, port], idx) => {
  relayNetworks[name] = {
    url: `http://127.0.0.1:${port}`,
    accounts: RELAY_KEYS[idx] ? [`0x${RELAY_KEYS[idx]}`] : []
  };
});

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.24",
    settings: {
      viaIR: true,
      optimizer: { enabled: true, runs: 200 }
    }
  },

  networks: {
    // === LOCAL DEVELOPMENT ===
    hardhat: {
      chainId: 31337,
      allowUnlimitedContractSize: true,
      blockGasLimit: 100000000,
      mining: {
        auto: false,
        interval: 2000,           // 2s/block (matches Base/OP L2)
        mempool: { order: "fifo" }
      },
      initialBaseFeePerGas: 1000000000,  // 1 Gwei
      gasPrice: 1000000000
    },

    // === TESTNETS ===
    baseSepolia: {
      url: BASE_SEPOLIA_RPC_URL || "",
      accounts: MY_PRIVATE_KEY ? [MY_PRIVATE_KEY] : []
    },
    ethereumSepolia: {
      url: ETHEREUM_SEPOLIA_RPC_URL || "",
      accounts: MY_PRIVATE_KEY ? [MY_PRIVATE_KEY] : []
    },

    // === 10 LOCAL RELAY CHAINS ===
    ...relayNetworks,

    // === SOURCE / DESTINATION ===
    sourceChain: {
      url: "http://127.0.0.1:8548",
      accounts: configuredAccounts(process.env.PRIVATE_KEY_SC1)
    },
    destinationChain: {
      url: "http://127.0.0.1:8549",
      accounts: configuredAccounts(process.env.PRIVATE_KEY_DC1 || process.env.PRIVATE_KEY)
    }
  },

  mocha: {
    timeout: 100000
  }
};
