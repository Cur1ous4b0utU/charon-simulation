"use strict";

require("@nomicfoundation/hardhat-toolbox");

module.exports = {
  solidity: "0.8.24",
  networks: {
    hardhat: {
      chainId: 31337,
      allowUnlimitedContractSize: true,
      blockGasLimit: 100000000,
      mining: { auto: true },
      throwOnTransactionFailures: false,
      throwOnCallFailures: false,
      initialBaseFeePerGas: 1000000000,
      gasPrice: 1000000000
    }
  }
};

