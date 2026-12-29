const prisma = require("../../config/prisma");
const {
    DEFAULT_MAX_RETRIES,
    NEWSLETTER_STATUS,
    processUnprocessedNewsletters
} = require("./processNewsletters");
const { markNewsletterFailed } = require("../persistence/persistNewsletterAnalysis");

const QUEUE_STATE = Object.freeze({
    IDLE: "idle",
    RUNNING: "running",
    STOPPING: "stopping",
    STOPPED: "stopped",
    COMPLETED: "completed"
});

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Default transactional query to select eligible unprocessed newsletters
 * WITHOUT flipping their DB status to "processing" up front.
 * Each row stays in its existing DB state ("pending" / "failed") until the
 * worker pops it one-by-one.
 */
async function defaultFetchEligibleNewsletters({
    messageIds,
    limit,
    resourceId,
    includeFailed = false
} = {}) {
    return prisma.$transaction(async (tx) => {
        const where = {
            isProcessed: false,
            status: includeFailed ? { in: ["pending", "failed"] } : "pending"
        };

        if (Array.isArray(messageIds) && messageIds.length > 0) {
            where.messageId = { in: messageIds };
        }

        if (Number.isInteger(resourceId) && resourceId > 0) {
            where.resourceId = resourceId;
        }

        const queryOptions = {
            where,
            select: {
                id: true,
                messageId: true,
                resourceId: true,
                status: true,
                createdAt: true,
                resource: {
                    select: { id: true, name: true }
                }
            },
            orderBy: [
                { createdAt: "asc" },
                { id: "asc" }
            ]
        };

        if (Number.isInteger(limit) && limit > 0) {
            queryOptions.take = limit;
        }

        const records = await tx.sourceContent.findMany(queryOptions);

        return records.map((record) => ({
            sourceContentId: record.id,
            messageId: record.messageId,
            resourceId: record.resourceId,
            resourceName: record.resource?.name || `Source #${record.resourceId}`,
            initialStatus: record.status
        }));
    });
}

/**
 * Transactional safeguard: ensures any cancelled/unstarted newsletters are
 * returned to status="pending" with isProcessed=false.
 */
async function defaultResetToPending(messageIds) {
    if (!Array.isArray(messageIds) || messageIds.length === 0) {
        return { count: 0 };
    }

    return prisma.$transaction(async (tx) => {
        return tx.sourceContent.updateMany({
            where: {
                messageId: { in: messageIds },
                isProcessed: false,
                status: { not: "completed" }
            },
            data: {
                status: NEWSLETTER_STATUS.PENDING
            }
        });
    });
}

/**
 * Reset any rows stuck in status="processing" (isProcessed=false) back to
 * status="pending" inside a transaction.
 */
async function defaultResetStuckProcessing() {
    return prisma.$transaction(async (tx) => {
        return tx.sourceContent.updateMany({
            where: {
                isProcessed: false,
                status: NEWSLETTER_STATUS.PROCESSING
            },
            data: {
                status: NEWSLETTER_STATUS.PENDING
            }
        });
    });
}

/**
 * Factory for the unified FIFO newsletter processing queue manager.
 *
 * Supports:
 * - Batch ("Process All") AND single-card ("Process") enqueuing into one queue
 * - Dynamic mid-run enqueuing (clicking Process on card B while card A runs
 *   appends B to the queue seamlessly)
 * - Sequential one-by-one execution reusing processUnprocessedNewsletters
 *   (so only the active newsletter enters DB status="processing", completed
 *   items persist immediately, and newly created labels are visible to later items)
 * - Rolling-average ETA & dynamic completion percentage recalculated after
 *   every Gemini completion
 * - Per-newsletter error isolation (one failure never halts the queue)
 * - Graceful Stop: finishes the currently processing newsletter, shows a
 *   "stopping" state meanwhile, and ensures untouched rows remain "pending"
 */
function createPipelineQueueManager(deps = {}) {
    const fetchEligibleFn = deps.fetchEligibleFn || defaultFetchEligibleNewsletters;
    const processOneFn = deps.processOneFn || processUnprocessedNewsletters;
    const markFailedFn = deps.markFailedFn || markNewsletterFailed;
    const resetToPendingFn = deps.resetToPendingFn || defaultResetToPending;
    const resetStuckFn = deps.resetStuckFn || defaultResetStuckProcessing;

    let runCounter = 0;
    let runId = null;
    let state = QUEUE_STATE.IDLE;
    let startedAt = null;
    let finishedAt = null;
    let stopRequested = false;

    let pendingQueue = []; // [{ messageId, resourceId, resourceName, maxRetries, delayMs }]
    let currentItem = null; // active newsletter metadata + live stage
    let results = []; // completed / failed item summaries for the current run
    let durationsMs = []; // actual duration in ms of each finished newsletter
    let completedCount = 0;
    let failedCount = 0;
    let cancelledCount = 0;
    let totalEnqueued = 0;
    let workerPromise = null;

    function resetRunState() {
        runCounter += 1;
        runId = `run_${Date.now()}_${runCounter}`;
        startedAt = Date.now();
        finishedAt = null;
        stopRequested = false;
        pendingQueue = [];
        currentItem = null;
        results = [];
        durationsMs = [];
        completedCount = 0;
        failedCount = 0;
        cancelledCount = 0;
        totalEnqueued = 0;
    }

    function getStatusSnapshot() {
        const now = Date.now();
        const finishedCount = completedCount + failedCount;
        const queuedCount = pendingQueue.length;
        const activeCount = currentItem ? 1 : 0;
        const remainingCount = activeCount + queuedCount;

        const percentComplete =
            totalEnqueued > 0
                ? Math.min(100, Math.round((finishedCount / totalEnqueued) * 100))
                : 0;

        const avgDurationMs =
            durationsMs.length > 0
                ? Math.round(
                      durationsMs.reduce((sum, d) => sum + d, 0) / durationsMs.length
                  )
                : null;

        const lastDurationMs =
            durationsMs.length > 0 ? durationsMs[durationsMs.length - 1] : null;

        let estimatedRemainingMs = null;

        if (remainingCount === 0) {
            estimatedRemainingMs = 0;
        } else if (avgDurationMs !== null) {
            const currentElapsed = currentItem ? now - currentItem.startedAt : 0;
            const currentRemaining = currentItem
                ? Math.max(1000, avgDurationMs - currentElapsed)
                : 0;
            const queuedRemaining = avgDurationMs * queuedCount;
            estimatedRemainingMs = Math.round(currentRemaining + queuedRemaining);
        }

        const statusByMessageId = {};

        for (const resItem of results) {
            statusByMessageId[resItem.messageId] = {
                state: resItem.status,
                durationMs: resItem.durationMs,
                error: resItem.error || null,
                errors: resItem.errors || []
            };
        }

        if (currentItem) {
            statusByMessageId[currentItem.messageId] = {
                state: "processing",
                stage: currentItem.stage,
                attempt: currentItem.attempt,
                maxRetries: currentItem.maxRetries,
                elapsedMs: now - currentItem.startedAt
            };
        }

        pendingQueue.forEach((queued, idx) => {
            statusByMessageId[queued.messageId] = {
                state: "queued",
                position: idx + 1
            };
        });

        return {
            runId,
            state,
            isActive: state === QUEUE_STATE.RUNNING || state === QUEUE_STATE.STOPPING,
            stopRequested,
            startedAt,
            finishedAt,
            elapsedMs: startedAt ? (finishedAt || now) - startedAt : 0,
            totalEnqueued,
            completedCount,
            failedCount,
            finishedCount,
            queuedCount,
            cancelledCount,
            remainingCount,
            percentComplete,
            avgDurationMs,
            lastDurationMs,
            estimatedRemainingMs,
            currentItem: currentItem
                ? {
                      ...currentItem,
                      elapsedMs: now - currentItem.startedAt
                  }
                : null,
            queuedItems: pendingQueue.map((item, idx) => ({
                messageId: item.messageId,
                resourceId: item.resourceId,
                resourceName: item.resourceName,
                position: idx + 1
            })),
            results,
            statusByMessageId
        };
    }

    async function interruptibleDelay(delayMs) {
        if (!delayMs || delayMs <= 0) return;

        const targetEnd = Date.now() + delayMs;
        while (!stopRequested && Date.now() < targetEnd) {
            const chunk = Math.min(100, targetEnd - Date.now());
            if (chunk > 0) {
                await sleep(chunk);
            }
        }
    }

    async function runWorkerLoop() {
        try {
            while (pendingQueue.length > 0 && !stopRequested) {
                const next = pendingQueue.shift();
                const itemStartedAt = Date.now();

                currentItem = {
                    messageId: next.messageId,
                    resourceId: next.resourceId,
                    resourceName: next.resourceName,
                    startedAt: itemStartedAt,
                    stage: "CLAIMING",
                    attempt: 0,
                    maxRetries: next.maxRetries
                };

                const onEvent = (event, payload) => {
                    if (!currentItem || currentItem.messageId !== next.messageId) return;

                    switch (event) {
                        case "PREPROCESSING_COMPLETE":
                            currentItem.stage = "CLAIMED";
                            break;
                        case "GEMINI_REQUEST_START":
                            currentItem.attempt += 1;
                            currentItem.stage = payload.isRetry
                                ? `RETRYING_GEMINI (${currentItem.attempt - 1}/${currentItem.maxRetries})`
                                : "ANALYZING_WITH_GEMINI";
                            break;
                        case "GEMINI_RESPONSE_RECEIVED":
                            currentItem.stage = "VALIDATING_STRUCTURE";
                            break;
                        case "LAYER1_VALIDATION_PASSED":
                            currentItem.stage = "ANALYZING_LABELS";
                            break;
                        case "LABEL_ANALYSIS_COMPLETED":
                        case "LABEL_ANALYSIS_SKIPPED":
                            currentItem.stage = "VALIDATING_BUSINESS";
                            break;
                        case "LAYER1_VALIDATION_FAILED":
                        case "LAYER2_VALIDATION_FAILED":
                            currentItem.stage = "VALIDATION_RETRY_PENDING";
                            break;
                        case "PERSISTENCE_START":
                            currentItem.stage = "SAVING_TO_DATABASE";
                            break;
                        default:
                            break;
                    }
                };

                try {
                    const summary = await processOneFn({
                        limit: 1,
                        messageIds: [next.messageId],
                        includeFailed: true,
                        maxRetries: next.maxRetries,
                        delayMs: 0,
                        verbose: true,
                        onEvent
                    });

                    const durationMs = Date.now() - itemStartedAt;
                    const itemSummary = summary.items?.[0];

                    if (summary.completedCount === 1 && itemSummary) {
                        durationsMs.push(durationMs);
                        completedCount += 1;
                        results.push({
                            messageId: next.messageId,
                            resourceId: next.resourceId,
                            resourceName: next.resourceName,
                            status: NEWSLETTER_STATUS.COMPLETED,
                            durationMs,
                            attempts: itemSummary.attempts,
                            retryCount: itemSummary.retryCount,
                            createdLabelsCount:
                                itemSummary.persistenceResult?.createdLabels?.length || 0,
                            resourceLabelsCount:
                                itemSummary.persistenceResult?.resourceLabels?.length || 0,
                            error: null,
                            finishedAt: Date.now()
                        });
                    } else if (summary.total === 0) {
                        // Already processed or claimed by another worker — do not skew Gemini ETA average
                        completedCount += 1;
                        results.push({
                            messageId: next.messageId,
                            resourceId: next.resourceId,
                            resourceName: next.resourceName,
                            status: NEWSLETTER_STATUS.COMPLETED,
                            durationMs,
                            attempts: 0,
                            retryCount: 0,
                            createdLabelsCount: 0,
                            resourceLabelsCount: 0,
                            error: null,
                            note: "Already processed or claimed.",
                            finishedAt: Date.now()
                        });
                    } else {
                        durationsMs.push(durationMs);
                        failedCount += 1;
                        const firstError =
                            itemSummary?.errors?.[0]?.message ||
                            "Newsletter processing failed.";
                        results.push({
                            messageId: next.messageId,
                            resourceId: next.resourceId,
                            resourceName: next.resourceName,
                            status: NEWSLETTER_STATUS.FAILED,
                            durationMs,
                            attempts: itemSummary?.attempts || 1,
                            retryCount: itemSummary?.retryCount || 0,
                            error: firstError,
                            errors: itemSummary?.errors || [],
                            finishedAt: Date.now()
                        });
                    }
                } catch (unexpectedError) {
                    // Fault isolation: never let one newsletter crash the rest of the queue
                    const durationMs = Date.now() - itemStartedAt;
                    durationsMs.push(durationMs);
                    failedCount += 1;

                    console.error(
                        `[Queue] Isolated error on newsletter "${next.messageId}":`,
                        unexpectedError
                    );

                    const isolatedErrors = [
                        {
                            layer: "PIPELINE",
                            path: "$",
                            code: "UNEXPECTED_PIPELINE_ERROR",
                            message:
                                unexpectedError.message ||
                                "Unexpected processing error."
                        }
                    ];

                    try {
                        await markFailedFn(next.messageId);
                    } catch (markErr) {
                        console.error(
                            `[Queue] Could not mark "${next.messageId}" as failed in DB:`,
                            markErr.message
                        );
                    }

                    results.push({
                        messageId: next.messageId,
                        resourceId: next.resourceId,
                        resourceName: next.resourceName,
                        status: NEWSLETTER_STATUS.FAILED,
                        durationMs,
                        attempts: currentItem?.attempt || 1,
                        retryCount: 0,
                        error: unexpectedError.message || "Unexpected processing error.",
                        errors: isolatedErrors,
                        finishedAt: Date.now()
                    });
                }

                currentItem = null;

                if (stopRequested) {
                    break;
                }

                if (next.delayMs > 0 && pendingQueue.length > 0) {
                    await interruptibleDelay(next.delayMs);
                }
            }

            if (stopRequested) {
                const cancelledIds = pendingQueue.map((item) => item.messageId);
                cancelledCount = cancelledIds.length;
                pendingQueue = [];

                // Transactional safety check: return any unstarted rows to "pending" & isProcessed=false
                try {
                    await resetToPendingFn(cancelledIds);
                } catch (resetErr) {
                    console.error(
                        "[Queue] Failed to reset cancelled newsletters to pending:",
                        resetErr.message
                    );
                }

                state = QUEUE_STATE.STOPPED;
            } else {
                state = QUEUE_STATE.COMPLETED;
            }
        } finally {
            currentItem = null;
            finishedAt = Date.now();
            workerPromise = null;
        }
    }

    async function enqueueNewsletters(options = {}) {
        const {
            messageIds,
            limit,
            resourceId,
            includeFailed = true,
            maxRetries = DEFAULT_MAX_RETRIES,
            delayMs = Number(process.env.GEMINI_REQUEST_DELAY_MS) || 0
        } = options;

        if (state === QUEUE_STATE.STOPPING) {
            const err = new Error(
                "Pipeline is currently stopping after the active newsletter finishes. Please wait a moment."
            );
            err.statusCode = 409;
            throw err;
        }

        const parsedResourceId =
            resourceId !== undefined && resourceId !== null && resourceId !== "all"
                ? Number(resourceId)
                : undefined;

        const parsedLimit =
            limit !== undefined && limit !== null && limit !== "all"
                ? Number(limit)
                : undefined;

        const eligible = await fetchEligibleFn({
            messageIds,
            limit: Number.isInteger(parsedLimit) && parsedLimit > 0 ? parsedLimit : undefined,
            resourceId:
                Number.isInteger(parsedResourceId) && parsedResourceId > 0
                    ? parsedResourceId
                    : undefined,
            includeFailed: Boolean(includeFailed)
        });

        const isCurrentlyRunning = state === QUEUE_STATE.RUNNING;

        if (!isCurrentlyRunning) {
            if (eligible.length === 0) {
                return {
                    started: false,
                    alreadyRunning: false,
                    enqueuedCount: 0,
                    skippedCount: 0,
                    message: "No unprocessed newsletters available to enqueue.",
                    snapshot: getStatusSnapshot()
                };
            }

            resetRunState();
            state = QUEUE_STATE.RUNNING;
        }

        const existingIds = new Set(pendingQueue.map((item) => item.messageId));
        if (currentItem) {
            existingIds.add(currentItem.messageId);
        }

        let enqueuedCount = 0;
        let skippedCount = 0;

        for (const record of eligible) {
            if (existingIds.has(record.messageId)) {
                skippedCount += 1;
                continue;
            }

            existingIds.add(record.messageId);
            pendingQueue.push({
                messageId: record.messageId,
                resourceId: record.resourceId,
                resourceName: record.resourceName,
                maxRetries: Number.isInteger(maxRetries) && maxRetries >= 0 ? maxRetries : DEFAULT_MAX_RETRIES,
                delayMs: Number.isFinite(delayMs) && delayMs >= 0 ? delayMs : 0
            });
            enqueuedCount += 1;
            totalEnqueued += 1;
        }

        if (!workerPromise && pendingQueue.length > 0) {
            workerPromise = runWorkerLoop();
        }

        return {
            started: !isCurrentlyRunning && enqueuedCount > 0,
            alreadyRunning: isCurrentlyRunning,
            enqueuedCount,
            skippedCount,
            message:
                enqueuedCount > 0
                    ? isCurrentlyRunning
                        ? `Added ${enqueuedCount} newsletter${enqueuedCount === 1 ? "" : "s"} to the active processing queue.`
                        : `Started processing ${enqueuedCount} newsletter${enqueuedCount === 1 ? "" : "s"}.`
                    : "Selected newsletter(s) are already in the active queue.",
            snapshot: getStatusSnapshot()
        };
    }

    function requestStop() {
        if (state === QUEUE_STATE.RUNNING) {
            stopRequested = true;
            state = QUEUE_STATE.STOPPING;

            return {
                stopping: true,
                message: currentItem
                    ? `Stopping after current newsletter (${currentItem.messageId}) completes...`
                    : "Stopping pipeline...",
                snapshot: getStatusSnapshot()
            };
        }

        if (state === QUEUE_STATE.STOPPING) {
            return {
                stopping: true,
                message: "Already stopping after current newsletter completes...",
                snapshot: getStatusSnapshot()
            };
        }

        return {
            stopping: false,
            message: "No active processing queue to stop.",
            snapshot: getStatusSnapshot()
        };
    }

    async function resetStuckProcessing() {
        if (state === QUEUE_STATE.RUNNING || state === QUEUE_STATE.STOPPING) {
            const err = new Error("Cannot reset stuck rows while the queue is active.");
            err.statusCode = 409;
            throw err;
        }

        const result = await resetStuckFn();
        return {
            resetCount: result.count,
            snapshot: getStatusSnapshot()
        };
    }

    async function waitForIdle() {
        if (workerPromise) {
            await workerPromise;
        }
        return getStatusSnapshot();
    }

    return {
        enqueueNewsletters,
        requestStop,
        getStatusSnapshot,
        resetStuckProcessing,
        waitForIdle
    };
}

const pipelineQueueManager = createPipelineQueueManager();

module.exports = {
    QUEUE_STATE,
    createPipelineQueueManager,
    pipelineQueueManager
};
