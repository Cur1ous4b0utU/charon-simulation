const { buildPoseidon } = require("circomlibjs");

async function buildBatchMerkleInput() {
    const poseidon = await buildPoseidon();
    const field = poseidon.F;
    const treeDepth = 20;
    const batchSize = 10;
    const leaves = [];
    for (let i = 0; i < batchSize; i += 1) {
        leaves.push(poseidon([BigInt(i + 1), BigInt(i + 100), BigInt(i + 200), BigInt(i)]));
    }
    const padded = [...leaves];
    while (padded.length < 16) padded.push(poseidon([0, 0, 0, 0]));
    const zeros = [poseidon([0, 0, 0, 0])];
    for (let i = 1; i < treeDepth; i += 1) zeros.push(poseidon([zeros[i - 1], zeros[i - 1]]));
    const layers = [padded];
    while (layers[layers.length - 1].length > 1) {
        const previous = layers[layers.length - 1];
        const next = [];
        for (let i = 0; i < previous.length; i += 2) next.push(poseidon([previous[i], previous[i + 1]]));
        layers.push(next);
    }
    let root = layers[layers.length - 1][0];
    for (let level = layers.length - 1; level < treeDepth; level += 1) root = poseidon([root, zeros[level]]);

    const pathElements = [];
    const pathIndices = [];
    for (let i = 0; i < batchSize; i += 1) {
        const elements = [];
        const indices = [];
        let currentIndex = i;
        for (let level = 0; level < layers.length - 1; level += 1) {
            const isRight = currentIndex % 2 === 1;
            const siblingIndex = isRight ? currentIndex - 1 : currentIndex + 1;
            elements.push(field.toString(layers[level][siblingIndex] || zeros[level]));
            indices.push(isRight ? 1 : 0);
            currentIndex = Math.floor(currentIndex / 2);
        }
        for (let level = layers.length - 1; level < treeDepth; level += 1) {
            elements.push(field.toString(zeros[level]));
            indices.push(0);
        }
        pathElements.push(elements);
        pathIndices.push(indices);
    }
    return {
        merkleRoot: field.toString(root),
        leaves: leaves.map((leaf) => field.toString(leaf)),
        pathElements,
        pathIndices,
    };
}

module.exports = { buildBatchMerkleInput };
