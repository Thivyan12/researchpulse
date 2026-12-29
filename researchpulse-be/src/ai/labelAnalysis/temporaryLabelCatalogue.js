const {
    EMBEDDING_MODEL,
    EMBEDDING_DIMENSIONS,
    TEMPORARY_LABEL_SIMILARITY_THRESHOLD
} = require("../config/gemini");
const { validateEmbeddingVector } = require("../embedding/embeddingService");

/**
 * Compute cosine similarity between two numeric vectors safely.
 * Returns a number in [-1, 1], or throws if vectors are invalid or mismatched.
 */
function cosineSimilarity(vecA, vecB) {
    if (!Array.isArray(vecA) || !Array.isArray(vecB)) {
        throw new Error("Both vectors must be arrays for cosine similarity.");
    }

    if (vecA.length === 0 || vecB.length === 0) {
        throw new Error("Vectors must be non-empty for cosine similarity.");
    }

    if (vecA.length !== vecB.length) {
        throw new Error(
            `Vector dimension mismatch for cosine similarity: ${vecA.length} vs ${vecB.length}.`
        );
    }

    let dot = 0;
    let normASq = 0;
    let normBSq = 0;

    for (let i = 0; i < vecA.length; i++) {
        const a = vecA[i];
        const b = vecB[i];

        if (
            typeof a !== "number" ||
            !Number.isFinite(a) ||
            typeof b !== "number" ||
            !Number.isFinite(b)
        ) {
            throw new Error(
                `Invalid non-finite vector component at index ${i}.`
            );
        }

        dot += a * b;
        normASq += a * a;
        normBSq += b * b;
    }

    if (normASq === 0 || normBSq === 0) {
        throw new Error(
            "Zero-norm vector encountered during cosine similarity calculation."
        );
    }

    return dot / (Math.sqrt(normASq) * Math.sqrt(normBSq));
}

function formatTempId(sequenceNumber) {
    return `TEMP_LABEL_${String(sequenceNumber).padStart(3, "0")}`;
}

/**
 * Factory creating a fresh, strictly newsletter-scoped temporary label catalogue.
 * Never store or share instances globally across newsletters or concurrent runs.
 */
function createTemporaryLabelCatalogue(options = {}) {
    const defaultThreshold =
        options.similarityThreshold !== undefined
            ? options.similarityThreshold
            : TEMPORARY_LABEL_SIMILARITY_THRESHOLD;
    const expectedModel = options.embeddingModel || EMBEDDING_MODEL;
    const expectedDimensions = options.embeddingDimensions || EMBEDDING_DIMENSIONS;

    const entries = [];
    const byTempId = new Map();

    function addEntry({
        label_name,
        label_description,
        embedding,
        embedding_model = expectedModel,
        embedding_dimensions = expectedDimensions,
        originating_task
    }) {
        if (!label_name || typeof label_name !== "string" || !label_name.trim()) {
            throw new Error("Temporary catalogue entry requires a non-empty label_name.");
        }

        if (
            !label_description ||
            typeof label_description !== "string" ||
            !label_description.trim()
        ) {
            throw new Error(
                "Temporary catalogue entry requires a non-empty label_description."
            );
        }

        if (embedding_model !== expectedModel) {
            throw new Error(
                `Embedding model mismatch for temporary catalogue: expected "${expectedModel}", received "${embedding_model}".`
            );
        }

        if (embedding_dimensions !== expectedDimensions) {
            throw new Error(
                `Embedding dimensions mismatch for temporary catalogue: expected ${expectedDimensions}, received ${embedding_dimensions}.`
            );
        }

        validateEmbeddingVector(embedding, expectedDimensions);

        const temporaryId = formatTempId(entries.length + 1);

        const entry = {
            temporary_id: temporaryId,
            label_name: label_name.trim(),
            label_description: label_description.trim(),
            embedding,
            embedding_model,
            embedding_dimensions,
            originating_task: originating_task
                ? {
                      sectionIndex: originating_task.sectionIndex,
                      labelIndex: originating_task.labelIndex
                  }
                : null
        };

        entries.push(entry);
        byTempId.set(temporaryId, entry);

        return entry;
    }

    /**
     * Search EVERY entry in the current newsletter's temporary catalogue.
     * Returns all entries with cosine similarity >= threshold, sorted descending.
     */
    function search(queryEmbedding, searchOptions = {}) {
        const threshold =
            searchOptions.threshold !== undefined
                ? searchOptions.threshold
                : defaultThreshold;
        const queryModel = searchOptions.embeddingModel || expectedModel;
        const queryDimensions =
            searchOptions.embeddingDimensions || expectedDimensions;

        if (queryModel !== expectedModel) {
            throw new Error(
                `Cannot compare embeddings from different models: query="${queryModel}", catalogue="${expectedModel}".`
            );
        }

        validateEmbeddingVector(queryEmbedding, queryDimensions);

        const matches = [];

        for (const entry of entries) {
            if (entry.embedding_model !== queryModel) {
                throw new Error(
                    `Model mismatch between query ("${queryModel}") and temporary entry "${entry.temporary_id}" ("${entry.embedding_model}").`
                );
            }

            const rawSimilarity = cosineSimilarity(queryEmbedding, entry.embedding);

            if (rawSimilarity >= threshold) {
                matches.push({
                    candidate_reference: entry.temporary_id,
                    candidate_source: "TEMPORARY",
                    label_id: null,
                    label_name: entry.label_name,
                    label_description: entry.label_description,
                    similarity: Number(rawSimilarity.toFixed(4))
                });
            }
        }

        matches.sort((a, b) => b.similarity - a.similarity);

        return matches;
    }

    function getByTemporaryId(temporaryId) {
        return byTempId.get(temporaryId) || null;
    }

    function getAllEntries() {
        return [...entries];
    }

    function size() {
        return entries.length;
    }

    return {
        addEntry,
        search,
        getByTemporaryId,
        getAllEntries,
        size
    };
}

module.exports = {
    cosineSimilarity,
    createTemporaryLabelCatalogue
};
