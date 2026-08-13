"use strict";

const INTRINSIC_DIMENSION = 4;
const MAUT_DIMENSION = 5;
const BASIS_ID = "helmert_zero_sum_5x4_v1";

// The first four columns of the normalized Helmert matrix.  Column j has
// j + 1 identical positive entries, one compensating negative entry, and
// zeros thereafter.  Hence B^T B = I_4 and 1^T B = 0 by construction.
const BASIS = Array.from({ length: MAUT_DIMENSION }, () =>
    Array(INTRINSIC_DIMENSION).fill(0));
for (let column = 0; column < INTRINSIC_DIMENSION; column++) {
    const denominator = Math.sqrt((column + 1) * (column + 2));
    for (let row = 0; row <= column; row++) BASIS[row][column] = 1 / denominator;
    BASIS[column + 1][column] = -(column + 1) / denominator;
}
Object.freeze(BASIS);
for (const row of BASIS) Object.freeze(row);

function assertVector(values, length, label) {
    if (!Array.isArray(values) || values.length !== length || !values.every(Number.isFinite)) {
        throw new RangeError(`${label} must contain exactly ${length} finite values`);
    }
}

function intrinsicToCentered(intrinsic) {
    assertVector(intrinsic, INTRINSIC_DIMENSION, "intrinsic action");
    return BASIS.map(row => row.reduce((sum, coefficient, column) =>
        sum + coefficient * intrinsic[column], 0));
}

function centeredToIntrinsic(centered, tolerance = 1e-8) {
    assertVector(centered, MAUT_DIMENSION, "centered displacement");
    const commonMode = centered.reduce((sum, value) => sum + value, 0) / MAUT_DIMENSION;
    if (Math.abs(commonMode) > tolerance) {
        throw new RangeError(`centered displacement has non-zero common mode ${commonMode}`);
    }
    return Array.from({ length: INTRINSIC_DIMENSION }, (_, column) =>
        BASIS.reduce((sum, row, index) => sum + row[column] * centered[index], 0));
}

function basisDiagnostics() {
    const gram = Array.from({ length: INTRINSIC_DIMENSION }, (_, left) =>
        Array.from({ length: INTRINSIC_DIMENSION }, (_, right) =>
            BASIS.reduce((sum, row) => sum + row[left] * row[right], 0)));
    const columnSums = Array.from({ length: INTRINSIC_DIMENSION }, (_, column) =>
        BASIS.reduce((sum, row) => sum + row[column], 0));
    const identityError = Math.max(...gram.flatMap((row, left) => row.map((value, right) =>
        Math.abs(value - (left === right ? 1 : 0)))));
    const zeroSumError = Math.max(...columnSums.map(Math.abs));
    return { basisId: BASIS_ID, rows: MAUT_DIMENSION, columns: INTRINSIC_DIMENSION,
        gram, columnSums, identityError, zeroSumError };
}

function covarianceAndEigenvalues(rows) {
    if (!Array.isArray(rows) || !rows.length) {
        return { count: 0, mean: Array(INTRINSIC_DIMENSION).fill(0),
            covariance: Array.from({ length: INTRINSIC_DIMENSION }, () =>
                Array(INTRINSIC_DIMENSION).fill(0)), eigenvalues: Array(INTRINSIC_DIMENSION).fill(0) };
    }
    rows.forEach(row => assertVector(row, INTRINSIC_DIMENSION, "intrinsic action row"));
    const mean = Array.from({ length: INTRINSIC_DIMENSION }, (_, column) =>
        rows.reduce((sum, row) => sum + row[column], 0) / rows.length);
    const denominator = Math.max(1, rows.length - 1);
    const covariance = Array.from({ length: INTRINSIC_DIMENSION }, (_, left) =>
        Array.from({ length: INTRINSIC_DIMENSION }, (_, right) => rows.reduce((sum, row) =>
            sum + (row[left] - mean[left]) * (row[right] - mean[right]), 0) / denominator));

    // Symmetric Jacobi diagonalization is deterministic and sufficient for the
    // four-dimensional audit matrix; no external numerical dependency is used.
    const matrix = covariance.map(row => [...row]);
    for (let sweep = 0; sweep < 64; sweep++) {
        let p = 0; let q = 1; let largest = 0;
        for (let i = 0; i < INTRINSIC_DIMENSION; i++) for (let j = i + 1; j < INTRINSIC_DIMENSION; j++) {
            if (Math.abs(matrix[i][j]) > largest) { largest = Math.abs(matrix[i][j]); p = i; q = j; }
        }
        if (largest < 1e-14) break;
        const angle = 0.5 * Math.atan2(2 * matrix[p][q], matrix[q][q] - matrix[p][p]);
        const cosine = Math.cos(angle); const sine = Math.sin(angle);
        const app = matrix[p][p]; const aqq = matrix[q][q]; const apq = matrix[p][q];
        matrix[p][p] = cosine * cosine * app - 2 * sine * cosine * apq + sine * sine * aqq;
        matrix[q][q] = sine * sine * app + 2 * sine * cosine * apq + cosine * cosine * aqq;
        matrix[p][q] = 0; matrix[q][p] = 0;
        for (let index = 0; index < INTRINSIC_DIMENSION; index++) {
            if (index === p || index === q) continue;
            const aip = matrix[index][p]; const aiq = matrix[index][q];
            matrix[index][p] = matrix[p][index] = cosine * aip - sine * aiq;
            matrix[index][q] = matrix[q][index] = sine * aip + cosine * aiq;
        }
    }
    const eigenvalues = Array.from({ length: INTRINSIC_DIMENSION }, (_, index) =>
        Math.max(0, matrix[index][index])).sort((left, right) => right - left);
    return { count: rows.length, mean, covariance, eigenvalues };
}

module.exports = { BASIS_ID, BASIS, INTRINSIC_DIMENSION, MAUT_DIMENSION,
    intrinsicToCentered, centeredToIntrinsic, basisDiagnostics, covarianceAndEigenvalues };
