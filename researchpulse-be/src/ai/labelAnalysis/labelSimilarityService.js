const { Prisma } = require("@prisma/client");
const prisma = require("../../config/prisma");
const {
    EMBEDDING_MODEL,
    EMBEDDING_DIMENSIONS,
    validateEmbeddingVector
} = require("../embedding/embeddingService");

const DEFAULT_PERSISTENT_LIMIT = 5;

/**
 * Validate and serialize a numeric vector into a pgvector literal string
 * (always passed as a bound SQL parameter, never concatenated into SQL).
 */
function formatVectorLiteral(embedding, expectedDimensions = EMBEDDING_DIMENSIONS) {
    validateEmbeddingVector(embedding, expectedDimensions);
    return `[${embedding.join(",")}]`;
}

/**
 * Retrieve Top-K semantically similar persistent canonical labels from
 * PostgreSQL using pgvector cosine distance (<=>) and the HNSW index.
 *
 * Strictly filters by embedding_model and embedding_dimensions so vectors
 * produced by different models are never compared.
 */
async function findSimilarPersistentLabels(
    {
        embedding,
        embeddingModel = EMBEDDING_MODEL,
        embeddingDimensions = EMBEDDING_DIMENSIONS,
        limit = DEFAULT_PERSISTENT_LIMIT
    },
    tx = null
) {
    const safeLimit =
        Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_PERSISTENT_LIMIT;
    const vectorLiteral = formatVectorLiteral(embedding, embeddingDimensions);

    const run = async (client) => {
        const rows = await client.$queryRaw`
            SELECT
                id,
                name,
                description,
                1 - (embedding <=> ${vectorLiteral}::vector) AS similarity
            FROM labels
            WHERE embedding IS NOT NULL
              AND embedding_model = ${embeddingModel}
              AND embedding_dimensions = ${embeddingDimensions}
            ORDER BY embedding <=> ${vectorLiteral}::vector
            LIMIT ${safeLimit}
        `;

        return rows.map((row) => ({
            candidate_reference: `PERSISTENT_${row.id}`,
            candidate_source: "PERSISTENT",
            label_id: Number(row.id),
            label_name: row.name,
            label_description: row.description,
            similarity: Number(Number(row.similarity).toFixed(4))
        }));
    };

    if (tx) {
        return run(tx);
    }

    return prisma.$transaction((client) => run(client));
}

/**
 * Independently verify in PostgreSQL that a selected persistent canonical
 * label still exists with the exact canonical name and description.
 */
async function verifyPersistentLabel(
    { labelId, labelName, labelDescription },
    tx = null
) {
    const run = async (client) => {
        const record = await client.label.findUnique({
            where: { id: labelId },
            select: { id: true, name: true, description: true }
        });

        if (!record) {
            return {
                valid: false,
                reason: `Persistent canonical label_id ${labelId} no longer exists in PostgreSQL.`
            };
        }

        if (record.name !== labelName) {
            return {
                valid: false,
                reason: `Persistent label_id ${labelId} name mismatch (DB="${record.name}", response="${labelName}").`
            };
        }

        if (record.description !== labelDescription) {
            return {
                valid: false,
                reason: `Persistent label_id ${labelId} description mismatch.`
            };
        }

        return { valid: true, record };
    };

    if (tx) {
        return run(tx);
    }

    return prisma.$transaction((client) => run(client));
}

module.exports = {
    DEFAULT_PERSISTENT_LIMIT,
    formatVectorLiteral,
    findSimilarPersistentLabels,
    verifyPersistentLabel
};
