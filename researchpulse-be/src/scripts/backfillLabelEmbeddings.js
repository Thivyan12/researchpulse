require("dotenv").config();

const prisma = require("../config/prisma");
const {
    EMBEDDING_MODEL,
    EMBEDDING_DIMENSIONS,
    generateLabelEmbedding
} = require("../ai/embedding/embeddingService");
const { formatVectorLiteral } = require("../ai/labelAnalysis/labelSimilarityService");

function parseArgs(argv) {
    const options = {
        force: false,
        limit: null,
        delayMs: 300,
        maxRetries: 2
    };

    for (const arg of argv) {
        if (arg === "--force") {
            options.force = true;
        } else if (arg.startsWith("--limit=")) {
            options.limit = Number(arg.split("=")[1]);
        } else if (arg.startsWith("--delay-ms=")) {
            options.delayMs = Number(arg.split("=")[1]);
        } else if (arg.startsWith("--max-retries=")) {
            options.maxRetries = Number(arg.split("=")[1]);
        }
    }

    return options;
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchLabelsNeedingBackfill({ force, limit }) {
    return prisma.$transaction(async (tx) => {
        const rows = force
            ? await tx.$queryRaw`
                SELECT id, name, description, embedding_model, embedding_dimensions
                FROM labels
                ORDER BY id ASC
            `
            : await tx.$queryRaw`
                SELECT id, name, description, embedding_model, embedding_dimensions
                FROM labels
                WHERE embedding IS NULL
                   OR embedding_model IS DISTINCT FROM ${EMBEDDING_MODEL}
                   OR embedding_dimensions IS DISTINCT FROM ${EMBEDDING_DIMENSIONS}
                ORDER BY id ASC
            `;

        if (Number.isInteger(limit) && limit > 0) {
            return rows.slice(0, limit);
        }

        return rows;
    });
}

async function persistEmbeddingForLabel(labelId, embeddingResult) {
    const vectorLiteral = formatVectorLiteral(
        embeddingResult.embedding,
        embeddingResult.embeddingDimensions
    );

    return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`
            UPDATE labels
            SET embedding = ${vectorLiteral}::vector,
                embedding_model = ${embeddingResult.embeddingModel},
                embedding_dimensions = ${embeddingResult.embeddingDimensions}
            WHERE id = ${labelId}
        `;
    });
}

async function main() {
    const options = parseArgs(process.argv.slice(2));

    console.log("============================================================");
    console.log("  ResearchPulse Canonical Label Embeddings Backfill");
    console.log("============================================================");
    console.log("Embedding Model      :", EMBEDDING_MODEL);
    console.log("Embedding Dimensions :", EMBEDDING_DIMENSIONS);
    console.log("Options              :", options);

    const totalLabels = await prisma.$transaction(async (tx) => tx.label.count());
    const targets = await fetchLabelsNeedingBackfill(options);
    const skippedCount = totalLabels - targets.length;

    console.log(
        `\nFound ${totalLabels} total label(s): ${targets.length} to embed, ${skippedCount} already up-to-date.\n`
    );

    if (targets.length === 0) {
        console.log("Nothing to backfill.");
        return;
    }

    let updatedCount = 0;
    const failures = [];

    for (let i = 0; i < targets.length; i++) {
        const label = targets[i];
        let succeeded = false;
        let lastError = null;

        for (let attempt = 1; attempt <= options.maxRetries + 1; attempt++) {
            try {
                const embeddingResult = await generateLabelEmbedding({
                    label_name: label.name,
                    label_description: label.description
                });

                await persistEmbeddingForLabel(label.id, embeddingResult);
                updatedCount += 1;
                succeeded = true;
                console.log(
                    `[${i + 1}/${targets.length}] UPDATED | id=${label.id} | "${label.name}"`
                );
                break;
            } catch (err) {
                lastError = err.message || String(err);
                console.warn(
                    `[${i + 1}/${targets.length}] ATTEMPT ${attempt} FAILED | id=${label.id} | "${label.name}" | ${lastError}`
                );
                if (attempt <= options.maxRetries) {
                    await sleep(1000 * attempt);
                }
            }
        }

        if (!succeeded) {
            failures.push({
                id: label.id,
                name: label.name,
                error: lastError
            });
        }

        if (options.delayMs > 0 && i < targets.length - 1) {
            await sleep(options.delayMs);
        }
    }

    console.log("\n============================================================");
    console.log("  Backfill Summary");
    console.log("============================================================");
    console.log({
        totalLabels,
        skippedCount,
        attemptedCount: targets.length,
        updatedCount,
        failedCount: failures.length,
        failures
    });

    if (failures.length > 0) {
        process.exitCode = 1;
    }
}

main()
    .catch((err) => {
        console.error("Backfill fatal error:", err);
        process.exitCode = 1;
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
