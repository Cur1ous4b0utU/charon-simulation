#!/bin/bash
# ============================================================
# Charon ZKP Circuit Compilation Script
# ============================================================
# Prerequisites:
#   - circom CLI: npm install -g circom
#   - snarkjs:    npm install -g snarkjs
#   - Node.js >= 16
#
# This script compiles the Poseidon Merkle Tree circuit and
# generates all artifacts needed for proof generation and verification.
# ============================================================

set -e

CIRCUIT_DIR="$(dirname "$0")"
BUILD_DIR="$CIRCUIT_DIR/../build/zkp"
CIRCUITS=("proof" "zkml_fedavg")

echo "=========================================="
echo "  CHARON ZKP CIRCUIT COMPILATION"
echo "=========================================="

# 1. Create build directory
mkdir -p "$BUILD_DIR"
echo "📁 Build directory: $BUILD_DIR"

# Download Powers of Tau once
POT_FILE="$BUILD_DIR/pot_final.ptau"
if [ ! -f "$POT_FILE" ]; then
    echo ""
    echo "⬇️  Downloading Powers of Tau (pot22)..."
    curl -L -o "$POT_FILE" "https://hermez.s3-eu-west-1.amazonaws.com/powersOfTau28_hez_final_22.ptau"
    echo "✅ Powers of Tau downloaded"
fi

compile_circuit() {
    local cname=$1
    echo ""
    echo "------------------------------------------"
    echo "🔨 Compiling circuit: $cname"
    echo "------------------------------------------"
    
    circom "$CIRCUIT_DIR/$cname.circom" --r1cs --wasm --sym -o "$BUILD_DIR" -l "$CIRCUIT_DIR/../node_modules"
    
    echo "🔑 Generating proving key..."
    snarkjs groth16 setup "$BUILD_DIR/$cname.r1cs" "$POT_FILE" "$BUILD_DIR/${cname}_0000.zkey"
    
    echo "🎲 Contributing to ceremony..."
    echo "charon-v2-ceremony-$(date +%s)" | snarkjs zkey contribute "$BUILD_DIR/${cname}_0000.zkey" "$BUILD_DIR/${cname}_final.zkey" --name="Charon V2 Contribution"
    
    echo "📋 Exporting verification key..."
    snarkjs zkey export verificationkey "$BUILD_DIR/${cname}_final.zkey" "$BUILD_DIR/${cname}_vkey.json"
    
    echo "📄 Exporting Solidity verifier..."
    local verifier_name="Verifier"
    if [ "$cname" == "zkml_fedavg" ]; then
        verifier_name="ZKMLVerifier"
    fi
    snarkjs zkey export solidityverifier "$BUILD_DIR/${cname}_final.zkey" "$CIRCUIT_DIR/../contracts/$verifier_name.sol"
    
    # Optional: for ZKMLVerifier, we need to rename the contract name from Groth16Verifier to ZKMLVerifier inside the file
    if [ "$cname" == "zkml_fedavg" ]; then
        # Replace contract name
        # We use node to safely replace the text without sed
        node -e "const fs=require('fs'); const file='$CIRCUIT_DIR/../contracts/$verifier_name.sol'; let c=fs.readFileSync(file, 'utf8'); c=c.replace(/contract Groth16Verifier/g, 'contract ZKMLVerifier'); fs.writeFileSync(file, c);"
    fi

    rm -f "$BUILD_DIR/${cname}_0000.zkey"
    echo "✅ Finished $cname"
}

for c in "${CIRCUITS[@]}"; do
    compile_circuit "$c"
done

echo ""
echo "=========================================="
echo "  ✅ ALL COMPILATIONS COMPLETE"
echo "=========================================="
