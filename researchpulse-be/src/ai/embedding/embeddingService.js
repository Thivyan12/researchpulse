const {
    embedderAi,
    EMBEDDING_MODEL,
    EMBEDDING_DIMENSIONS
} = require("../config/gemini");

/**
 * Build the canonical text representation used for all label embeddings.
 */
function buildEmbeddingText({ label_name, label_description }) {
    const name = typeof label_name === "string" ? label_name.trim() : "";
    const description =
        typeof label_description === "string" ? label_description.trim() : "";

    if (!name) {
        throw new Error("label_name is required to generate an embedding.");
    }

    if (!description) {
        throw new Error("label_description is required to generate an embedding.");
    }

    return `Label: ${name}\n\nDescription: ${description}`;
}

/**
 * Validate vector type, exact dimension count, finite values, and non-zero norm.
 */
function validateEmbeddingVector(vector, expectedDimensions = EMBEDDING_DIMENSIONS) {
    if (!Array.isArray(vector) || vector.length === 0) {
        throw new Error("Embedding vector must be a non-empty array.");
    }

    if (
        Number.isInteger(expectedDimensions) &&
        expectedDimensions > 0 &&
        vector.length !== expectedDimensions
    ) {
        throw new Error(
            `Embedding vector dimension mismatch: expected ${expectedDimensions}, received ${vector.length}.`
        );
    }

    let sumSquares = 0;

    for (let i = 0; i < vector.length; i++) {
        const value = vector[i];
        if (typeof value !== "number" || !Number.isFinite(value)) {
            throw new Error(
                `Embedding vector contains invalid non-finite value at index ${i}.`
            );
        }
        sumSquares += value * value;
    }

    const norm = Math.sqrt(sumSquares);

    if (norm === 0) {
        throw new Error("Embedding vector has zero norm and cannot be used for cosine similarity.");
    }

    return norm;
}

/**
 * L2-normalize an embedding vector (recommended for Matryoshka sub-dimensions).
 */
function l2Normalize(vector, precomputedNorm = null) {
    const norm =
        precomputedNorm !== null
            ? precomputedNorm
            : validateEmbeddingVector(vector, vector.length);

    return vector.map((value) => value / norm);
}

/**
 * Generate a validated, normalized embedding for one proposed or canonical label.
 * Performs NO database persistence.
 */
async function generateLabelEmbedding(
    { label_name, label_description },
    options = {}
) {
    const client = options.client || embedderAi;
    const model = (options.model || EMBEDDING_MODEL).trim();
    const dimensions = options.dimensions || EMBEDDING_DIMENSIONS;
    const taskType = options.taskType || "SEMANTIC_SIMILARITY";

    if (!options.client && !process.env.GEMINI_EMBEDDER_KEY) {
        throw new Error(
            "GEMINI_EMBEDDER_KEY environment variable is not configured."
        );
    }

    const text = buildEmbeddingText({ label_name, label_description });

    let response;
    try {
        response = await client.models.embedContent({
            model,
            contents: text,
            config: {
                taskType,
                outputDimensionality: dimensions
            }
        });
    } catch (error) {
        throw new Error(
            `Embedding API request failed (${model}): ${error.message || String(error)}`
        );
    }

    const rawValues =
        response?.embeddings?.[0]?.values ||
        response?.embedding?.values ||
        null;

    const norm = validateEmbeddingVector(rawValues, dimensions);
    const normalizedEmbedding = l2Normalize(rawValues, norm);

    return {
        embedding: normalizedEmbedding,
        embeddingModel: model,
        embeddingDimensions: dimensions
    };
}

module.exports = {
    EMBEDDING_MODEL,
    EMBEDDING_DIMENSIONS,
    buildEmbeddingText,
    validateEmbeddingVector,
    l2Normalize,
    generateLabelEmbedding
};
