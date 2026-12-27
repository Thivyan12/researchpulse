const prisma = require("../../config/prisma");
const { NEWSLETTER_STATUS } = require("../preprocessing/prepareNewsletterBatch");
const { normalizeText } = require("../validation/businessValidator");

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
        // 1. Re-verify SourceContent state inside the transaction
        const sourceContent = await tx.sourceContent.findUnique({
            where: { messageId },
            select: {
                id: true,
                messageId: true,
                resourceId: true,
                isProcessed: true,
                status: true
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
        await tx.sourceContent.update({
            where: { messageId },
            data: {
                isProcessed: true,
                status: NEWSLETTER_STATUS.COMPLETED
            }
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
 * Finalize DB persistence for all tracked newsletters after processing:
 * - Completed items: atomically write Labels, ResourceLabels, isProcessed=true, status="completed".
 *   If DB persistence fails, update status="failed" (leaving isProcessed=false).
 * - Failed items: update SourceContent.status="failed" in a transaction while keeping isProcessed=false.
 */
async function persistBatchResults(
    trackedItems,
    {
        persistSingle = persistNewsletterAnalysis,
        markFailed = markNewsletterFailed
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

    return trackedItems;
}

module.exports = {
    persistNewsletterAnalysis,
    markNewsletterFailed,
    persistBatchResults
};
