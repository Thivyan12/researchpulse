const prisma = require("../../config/prisma");
const { NEWSLETTER_STATUS } = require("../preprocessing/prepareNewsletterBatch");
const { normalizeText } = require("../validation/businessValidator");
const { formatVectorLiteral } = require("../labelAnalysis/labelSimilarityService");

/**
 * Persist a single validated newsletter analysis atomically inside a Prisma
 * transaction:
 * 1. Verify SourceContent exists, matches resourceId, and isProcessed === false.
 * 2. Resolve REUSE labels and create new CREATE labels (race-safe, deduplicated).
 * 3. Aggregate label occurrences per (messageId, resourceId, labelId) and
 *    upsert ResourceLabel records.
 * 4. Mark SourceContent.isProcessed = true and status = "completed" ONLY as the
 *    final step of the transaction so any error rolls back all writes.
 */
async function persistNewsletterAnalysis(trackedItem, db = prisma) {
    if (!trackedItem || trackedItem.status !== NEWSLETTER_STATUS.COMPLETED) {
        throw new Error(
            `Refusing to persist newsletter "${trackedItem?.message_id}" because status is "${trackedItem?.status}" (must be "completed").`
        );
    }

    const validatedOutput = trackedItem.validatedOutput;

    if (!validatedOutput) {
        throw new Error(
            `Refusing to persist newsletter "${trackedItem.message_id}": validatedOutput is missing.`
        );
    }

    const { message_id: messageId, resource_id: resourceId, sections } = validatedOutput;

    return db.$transaction(async (tx) => {
        // 1. Re-verify SourceContent state and ownership inside the transaction
        const sourceContent = await tx.sourceContent.findUnique({
            where: { messageId },
            select: {
                id: true,
                messageId: true,
                resourceId: true,
                isProcessed: true,
                status: true,
                processingToken: true
            }
        });

        if (!sourceContent) {
            throw new Error(`SourceContent "${messageId}" not found during persistence.`);
        }

        if (sourceContent.isProcessed) {
            throw new Error(`SourceContent "${messageId}" is already marked as processed.`);
        }

        if (sourceContent.resourceId !== resourceId) {
            throw new Error(
                `SourceContent "${messageId}" resourceId mismatch (DB=${sourceContent.resourceId}, output=${resourceId}).`
            );
        }

        if (
            trackedItem.processing_token &&
            sourceContent.processingToken &&
            sourceContent.processingToken !== trackedItem.processing_token
        ) {
            throw new Error(
                `SourceContent "${messageId}" processing ownership token mismatch; refusing stale persistence.`
            );
        }

        const createdLabels = [];
        const reusedLabelIds = new Set();
        const occurrenceMap = new Map(); // labelId -> occurrenceCount
        const batchCreateCache = new Map(); // normalizedName -> label record

        // 2. Resolve REUSE labels and create CREATE labels
        for (const section of sections) {
            if (!Array.isArray(section.labels) || section.labels.length === 0) {
                continue;
            }

            for (const label of section.labels) {
                let resolvedLabelId;

                if (label.decision === "REUSE") {
                    const existingLabel = await tx.label.findUnique({
                        where: { id: label.label_id },
                        select: { id: true, name: true, description: true }
                    });

                    if (!existingLabel) {
                        throw new Error(
                            `REUSE label_id ${label.label_id} not found in Labels table during persistence.`
                        );
                    }

                    resolvedLabelId = existingLabel.id;
                    reusedLabelIds.add(resolvedLabelId);
                } else if (label.decision === "CREATE") {
                    const trimmedName = label.label_name.trim();
                    const trimmedDescription = label.label_description.trim();
                    const normalizedName = normalizeText(trimmedName);

                    if (batchCreateCache.has(normalizedName)) {
                        resolvedLabelId = batchCreateCache.get(normalizedName).id;
                    } else {
                        // Case-insensitive lookup first to prevent duplicate labels
                        // across concurrent runs or earlier newsletters in the same batch
                        const existingByName = await tx.label.findFirst({
                            where: {
                                name: {
                                    equals: trimmedName,
                                    mode: "insensitive"
                                }
                            },
                            select: { id: true, name: true, description: true }
                        });

                        if (existingByName) {
                            resolvedLabelId = existingByName.id;
                            reusedLabelIds.add(resolvedLabelId);
                            batchCreateCache.set(normalizedName, existingByName);
                        } else {
                            // Atomic upsert on unique name prevents transaction-aborting race errors
                            const newLabel = await tx.label.upsert({
                                where: { name: trimmedName },
                                update: {},
                                create: {
                                    name: trimmedName,
                                    description: trimmedDescription
                                },
                                select: { id: true, name: true, description: true }
                            });

                            // Persist pre-generated embedding for the newly created canonical label
                            const embeddingMeta =
                                trackedItem.labelEmbeddings instanceof Map
                                    ? trackedItem.labelEmbeddings.get(normalizedName)
                                    : null;

                            if (embeddingMeta && Array.isArray(embeddingMeta.embedding)) {
                                const vectorLiteral = formatVectorLiteral(
                                    embeddingMeta.embedding,
                                    embeddingMeta.embeddingDimensions
                                );

                                await tx.$executeRaw`
                                    UPDATE labels
                                    SET embedding = ${vectorLiteral}::vector,
                                        embedding_model = ${embeddingMeta.embeddingModel},
                                        embedding_dimensions = ${embeddingMeta.embeddingDimensions}
                                    WHERE id = ${newLabel.id}
                                `;
                            }

                            resolvedLabelId = newLabel.id;
                            createdLabels.push(newLabel);
                            batchCreateCache.set(normalizedName, newLabel);
                        }
                    }
                } else {
                    throw new Error(`Unsupported label decision "${label.decision}" during persistence.`);
                }

                // Aggregate occurrences across sections of this newsletter
                occurrenceMap.set(
                    resolvedLabelId,
                    (occurrenceMap.get(resolvedLabelId) || 0) + 1
                );
            }
        }

        // 3. Persist aggregated ResourceLabel records
        const resourceLabels = [];

        for (const [labelId, occurrenceCount] of occurrenceMap.entries()) {
            const record = await tx.resourceLabel.upsert({
                where: {
                    messageId_resourceId_labelId: {
                        messageId,
                        resourceId,
                        labelId
                    }
                },
                create: {
                    messageId,
                    resourceId,
                    labelId,
                    occurrenceCount
                },
                update: {
                    occurrenceCount
                }
            });

            resourceLabels.push(record);
        }

        // 4. Mark SourceContent as completed and processed ONLY after all writes succeed
        const completionData = {
            isProcessed: true,
            status: NEWSLETTER_STATUS.COMPLETED
        };
        if (trackedItem.processing_token !== undefined && trackedItem.processing_token !== null) {
            completionData.processingToken = null;
        }

        await tx.sourceContent.update({
            where: { messageId },
            data: completionData
        });

        return {
            messageId,
            resourceId,
            sectionsCount: sections.length,
            createdLabels,
            reusedLabelIds: Array.from(reusedLabelIds),
            resourceLabels,
            isProcessed: true,
            status: NEWSLETTER_STATUS.COMPLETED
        };
    });
}

/**
 * Mark a failed newsletter's SourceContent.status = "failed" inside a
 * transaction while preserving isProcessed = false.
 */
async function markNewsletterFailed(messageId, db = prisma) {
    return db.$transaction(async (tx) => {
        return tx.sourceContent.update({
            where: { messageId },
            data: {
                status: NEWSLETTER_STATUS.FAILED
            },
            select: {
                messageId: true,
                status: true,
                isProcessed: true
            }
        });
    });
}

/**
 * Concurrency-safe targeted reset for a newsletter whose label analysis failed:
 * verifies the operation still owns the processing attempt via processingToken
 * before resetting ONLY that newsletter to status="pending", isProcessed=false.
 * Stale failure handlers with mismatched tokens update 0 rows.
 */
async function resetNewsletterToPendingOwned(
    messageId,
    processingToken = null,
    db = prisma
) {
    const where = {
        messageId,
        isProcessed: false,
        status: NEWSLETTER_STATUS.PROCESSING
    };

    if (processingToken) {
        where.processingToken = processingToken;
    }

    return db.$transaction(async (tx) => {
        return tx.sourceContent.updateMany({
            where,
            data: {
                status: NEWSLETTER_STATUS.PENDING,
                processingToken: null
            }
        });
    });
}

/**
 * Finalize DB persistence for all tracked newsletters after processing:
 * - Completed items: atomically write Labels (+ embeddings), ResourceLabels,
 *   isProcessed=true, status="completed".
 * - Label-analysis failures (resetToPendingOnFinalize=true): ownership-verified
 *   reset of ONLY that newsletter back to status="pending", isProcessed=false.
 * - Other failed items: update SourceContent.status="failed" while keeping isProcessed=false.
 */
async function persistBatchResults(
    trackedItems,
    {
        persistSingle = persistNewsletterAnalysis,
        markFailed = markNewsletterFailed,
        resetPendingOwned = resetNewsletterToPendingOwned
    } = {}
) {
    for (const item of trackedItems) {
        if (item.status === NEWSLETTER_STATUS.COMPLETED) {
            try {
                item.persistenceResult = await persistSingle(item);
            } catch (error) {
                item.status = NEWSLETTER_STATUS.FAILED;
                item.persistenceResult = null;
                item.errors = [
                    ...item.errors,
                    {
                        layer: "PERSISTENCE",
                        path: "$",
                        code: "DB_PERSISTENCE_ERROR",
                        message: error.message
                    }
                ];

                try {
                    await markFailed(item.message_id);
                } catch (statusError) {
                    item.errors.push({
                        layer: "DATABASE",
                        path: "$",
                        code: "DB_STATUS_UPDATE_ERROR",
                        message: `Failed to update status to "failed": ${statusError.message}`
                    });
                }
            }
        } else if (item.status === NEWSLETTER_STATUS.FAILED) {
            if (item.resetToPendingOnFinalize) {
                try {
                    await resetPendingOwned(item.message_id, item.processing_token);
                } catch (resetError) {
                    item.errors = [
                        ...item.errors,
                        {
                            layer: "DATABASE",
                            path: "$",
                            code: "DB_RESET_PENDING_ERROR",
                            message: `Failed to reset newsletter to "pending": ${resetError.message}`
                        }
                    ];
                }
            } else {
                try {
                    await markFailed(item.message_id);
                } catch (statusError) {
                    item.errors = [
                        ...item.errors,
                        {
                            layer: "DATABASE",
                            path: "$",
                            code: "DB_STATUS_UPDATE_ERROR",
                            message: `Failed to update status to "failed": ${statusError.message}`
                        }
                    ];
                }
            }
        }
    }

    return trackedItems;
}

module.exports = {
    persistNewsletterAnalysis,
    markNewsletterFailed,
    resetNewsletterToPendingOwned,
    persistBatchResults
};
