const crypto = require("crypto");
const { Prisma } = require("@prisma/client");
const prisma = require("../../config/prisma");

const NEWSLETTER_STATUS = Object.freeze({
    PENDING: "pending",
    PROCESSING: "processing",
    COMPLETED: "completed",
    FAILED: "failed"
});

/**
 * Map Prisma Label records ({ id, name, description }) to the canonical
 * catalogue shape expected by the Gemini system prompt.
 */
function formatLabelCatalogue(labels) {
    return labels.map((label) => ({
        label_id: label.id,
        label_name: label.name,
        label_description: label.description
    }));
}

/**
 * Retrieve all existing canonical labels inside a transaction (or active tx).
 */
async function fetchLabelCatalogue(tx = null) {
    const run = async (client) => {
        const rawLabels = await client.label.findMany({
            select: {
                id: true,
                name: true,
                description: true
            },
            orderBy: {
                id: "asc"
            }
        });

        return {
            rawLabels,
            availableLabels: formatLabelCatalogue(rawLabels)
        };
    };

    if (tx) {
        return run(tx);
    }

    return prisma.$transaction((client) => run(client));
}

/**
 * Atomically claim pending unprocessed newsletters inside a transaction using
 * PostgreSQL FOR UPDATE SKIP LOCKED and transition their DB status from
 * "pending" -> "processing". This prevents concurrent requests from fetching
 * and processing the same SourceContent rows simultaneously.
 */
async function claimUnprocessedNewsletters(options = {}, tx = null) {
    const { limit, messageIds, includeFailed = false } = options;

    const run = async (client) => {
        const statusCondition = includeFailed
            ? Prisma.sql`status IN ('pending'::"ProcessingStatus", 'failed'::"ProcessingStatus")`
            : Prisma.sql`status = 'pending'::"ProcessingStatus"`;

        const conditions = [
            Prisma.sql`is_processed = false`,
            statusCondition
        ];

        if (Array.isArray(messageIds) && messageIds.length > 0) {
            conditions.push(Prisma.sql`message_id IN (${Prisma.join(messageIds)})`);
        }

        const whereClause = Prisma.join(conditions, " AND ");
        const limitClause =
            Number.isInteger(limit) && limit > 0
                ? Prisma.sql`LIMIT ${limit}`
                : Prisma.empty;

        // Lock eligible rows so concurrent workers skip them instead of colliding
        const lockedRows = await client.$queryRaw`
            SELECT id
            FROM source_contents
            WHERE ${whereClause}
            ORDER BY created_at ASC, id ASC
            ${limitClause}
            FOR UPDATE SKIP LOCKED
        `;

        if (!lockedRows || lockedRows.length === 0) {
            return [];
        }

        const claimedIds = lockedRows.map((row) => row.id);

        // Immediately mark each claimed row as "processing" with a unique ownership
        // token inside the same transaction so stale failure handlers cannot reset a newer claim.
        for (const id of claimedIds) {
            await client.sourceContent.update({
                where: { id },
                data: {
                    status: NEWSLETTER_STATUS.PROCESSING,
                    processingToken: crypto.randomUUID()
                }
            });
        }

        // Fetch full claimed records in deterministic order
        const claimedRecords = await client.sourceContent.findMany({
            where: {
                id: { in: claimedIds }
            },
            select: {
                id: true,
                messageId: true,
                resourceId: true,
                content: true,
                status: true,
                processingToken: true,
                createdAt: true
            },
            orderBy: [
                { createdAt: "asc" },
                { id: "asc" }
            ]
        });

        return claimedRecords
            .filter((record) => Number.isInteger(record.resourceId) && record.resourceId > 0)
            .map((record) => ({
                source_content_id: record.id,
                message_id: record.messageId,
                resource_id: record.resourceId,
                newsletter_content: record.content,
                status: record.status,
                processing_token: record.processingToken
            }));
    };

    if (tx) {
        return run(tx);
    }

    return prisma.$transaction((client) => run(client));
}

/**
 * Pre-process all labels and atomically claim pending unprocessed newsletters
 * inside a single Prisma transaction.
 */
async function prepareNewsletterBatch(options = {}) {
    return prisma.$transaction(async (tx) => {
        const { rawLabels, availableLabels } = await fetchLabelCatalogue(tx);
        const newsletters = await claimUnprocessedNewsletters(options, tx);

        return {
            rawLabels,
            availableLabels,
            newsletters
        };
    });
}

/**
 * Create per-newsletter tracking items for claimed newsletters (already marked
 * "processing" in PostgreSQL).
 */
function createNewsletterTrackingItems(newsletters) {
    return newsletters.map((newsletter) => ({
        source_content_id: newsletter.source_content_id,
        message_id: newsletter.message_id,
        resource_id: newsletter.resource_id,
        newsletter_content: newsletter.newsletter_content,
        processing_token: newsletter.processing_token || null,
        status: NEWSLETTER_STATUS.PROCESSING,
        needsRetry: false,
        resetToPendingOnFinalize: false,
        attempts: 0,
        retryCount: 0,
        lastResponse: null,
        errors: [],
        validatedOutput: null,
        labelEmbeddings: null,
        persistenceResult: null
    }));
}

module.exports = {
    NEWSLETTER_STATUS,
    formatLabelCatalogue,
    fetchLabelCatalogue,
    claimUnprocessedNewsletters,
    prepareNewsletterBatch,
    createNewsletterTrackingItems
};
