const analyzeNewsletter = require("../analyzeNewsletter");
const {
    NEWSLETTER_STATUS,
    prepareNewsletterBatch,
    fetchLabelCatalogue,
    createNewsletterTrackingItems
} = require("../preprocessing/prepareNewsletterBatch");
const { validateStructure } = require("../validation/structuralValidator");
const { processLabelAnalysis } = require("../labelAnalysis/processLabelAnalysis");
const { validateBusiness } = require("../validation/businessValidator");
const {
    persistNewsletterAnalysis,
    markNewsletterFailed,
    resetNewsletterToPendingOwned,
    persistBatchResults
} = require("../persistence/persistNewsletterAnalysis");

const DEFAULT_MAX_RETRIES = 3;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveMaxRetries(optionValue) {
    const raw =
        optionValue !== undefined
            ? optionValue
            : process.env.GEMINI_MAX_RETRIES !== undefined
                ? Number(process.env.GEMINI_MAX_RETRIES)
                : DEFAULT_MAX_RETRIES;

    if (!Number.isInteger(raw) || raw < 0) {
        return DEFAULT_MAX_RETRIES;
    }

    return raw;
}

function resolveDelayMs(optionValue) {
    const raw =
        optionValue !== undefined
            ? optionValue
            : process.env.GEMINI_REQUEST_DELAY_MS !== undefined
                ? Number(process.env.GEMINI_REQUEST_DELAY_MS)
                : 0;

    if (!Number.isFinite(raw) || raw < 0) {
        return 0;
    }

    return raw;
}

/**
 * Execute one Gemini call + two-layer validation for a single claimed newsletter.
 *
 * Important:
 * - Gemini API errors, Layer 1 structural errors, and Layer 2 business validation
 *   errors are retryable (sent back to Gemini up to maxRetries).
 * - Database exceptions thrown by validateBusinessFn are distinguished as
 *   DATABASE infrastructure failures: they immediately fail the item without
 *   reporting a DB outage to Gemini as an invalid label decision.
 */
async function evaluateSingleNewsletter({
    item,
    availableLabels,
    retryContext,
    isFinalAttempt,
    analyzeFn,
    validateStructureFn,
    processLabelAnalysisFn,
    validateBusinessFn,
    log
}) {
    item.status = NEWSLETTER_STATUS.PROCESSING;
    item.needsRetry = false;
    item.resetToPendingOnFinalize = false;
    item.labelEmbeddings = null;
    item.attempts += 1;

    const attemptLabel = retryContext
        ? `Retry ${retryContext.retry_attempt} (Attempt ${item.attempts})`
        : `Initial Attempt (${item.attempts})`;

    log("GEMINI_REQUEST_START", {
        message_id: item.message_id,
        resource_id: item.resource_id,
        attempt: attemptLabel,
        availableLabelsCount: availableLabels.length,
        contentLength: (item.newsletter_content || "").length,
        isRetry: Boolean(retryContext),
        previousErrors: retryContext ? retryContext.validation_errors : undefined
    });

    let rawResponse;
    const startedAt = Date.now();

    try {
        rawResponse = await analyzeFn({
            message_id: item.message_id,
            resource_id: item.resource_id,
            available_labels: availableLabels,
            newsletter_content: item.newsletter_content,
            retry_context: retryContext
        });
    } catch (apiError) {
        const durationMs = Date.now() - startedAt;
        item.errors = [
            {
                layer: "AI_API",
                path: "$",
                code: "GEMINI_API_ERROR",
                message: apiError.message || "Gemini API call failed."
            }
        ];

        log("GEMINI_API_ERROR", {
            message_id: item.message_id,
            attempt: attemptLabel,
            durationMs,
            error: apiError.message || String(apiError)
        });

        if (isFinalAttempt) {
            item.status = NEWSLETTER_STATUS.FAILED;
            item.needsRetry = false;
        } else {
            item.status = NEWSLETTER_STATUS.PROCESSING;
            item.needsRetry = true;
        }
        return;
    }

    const durationMs = Date.now() - startedAt;
    item.lastResponse = rawResponse;

    log("GEMINI_RESPONSE_RECEIVED", {
        message_id: item.message_id,
        attempt: attemptLabel,
        durationMs,
        responseLength: typeof rawResponse === "string" ? rawResponse.length : 0,
        rawResponse
    });

    // Layer 1: Structural Validation
    const structuralResult = validateStructureFn(rawResponse);

    if (!structuralResult.valid) {
        item.errors = structuralResult.errors;

        log("LAYER1_VALIDATION_FAILED", {
            message_id: item.message_id,
            attempt: attemptLabel,
            errors: structuralResult.errors
        });

        if (isFinalAttempt) {
            item.status = NEWSLETTER_STATUS.FAILED;
            item.needsRetry = false;
        } else {
            item.status = NEWSLETTER_STATUS.PROCESSING;
            item.needsRetry = true;
        }
        return;
    }

    log("LAYER1_VALIDATION_PASSED", {
        message_id: item.message_id,
        attempt: attemptLabel,
        sectionsCount: structuralResult.data.sections.length
    });

    // Context-Aware Sequential Label Analysis (between Layer 1 and Layer 2)
    let labelAnalysisResult;

    try {
        labelAnalysisResult = await processLabelAnalysisFn(structuralResult.data, {
            log
        });
    } catch (labelErr) {
        labelAnalysisResult = {
            completed: false,
            tasks: [],
            failedTask: null,
            error: labelErr.message || String(labelErr),
            embeddingsByNormalizedName: new Map()
        };
    }

    if (!labelAnalysisResult || !labelAnalysisResult.completed) {
        // Isolate label-analysis failure from newsletter Gemini retries:
        // Do NOT send to newsletter retry loop, do NOT run business validation or persistence,
        // and reset ONLY this newsletter back to pending/unprocessed with ownership verification.
        const failedTask = labelAnalysisResult?.failedTask;
        const path = failedTask
            ? `$.sections[${failedTask.sectionIndex}].labels[${failedTask.labelIndex}]`
            : "$";

        item.errors = [
            {
                layer: "LABEL_ANALYSIS",
                path,
                code: "LABEL_ANALYSIS_FAILED",
                message:
                    labelAnalysisResult?.error ||
                    "Context-aware label analysis did not complete for all CREATE labels."
            }
        ];
        item.labelEmbeddings = null;
        item.status = NEWSLETTER_STATUS.FAILED;
        item.needsRetry = false;
        item.resetToPendingOnFinalize = true;

        log("LABEL_ANALYSIS_ABORTED", {
            message_id: item.message_id,
            attempt: attemptLabel,
            error: item.errors[0].message
        });
        return;
    }

    item.labelEmbeddings = labelAnalysisResult.embeddingsByNormalizedName || new Map();

    // Layer 2: Business Validation (isolated from DB outages)
    let businessResult;

    try {
        businessResult = await validateBusinessFn(structuralResult.data, {
            message_id: item.message_id,
            resource_id: item.resource_id
        });
    } catch (dbError) {
        // Distinguish database/infrastructure failure from Gemini output errors:
        // Never report a database outage to Gemini as an incorrect label decision.
        item.errors = [
            {
                layer: "DATABASE",
                path: "$",
                code: "BUSINESS_VALIDATION_DB_ERROR",
                message:
                    dbError.message ||
                    "Database error occurred during business validation."
            }
        ];
        item.status = NEWSLETTER_STATUS.FAILED;
        item.needsRetry = false;

        log("LAYER2_DB_ERROR", {
            message_id: item.message_id,
            attempt: attemptLabel,
            error: dbError.message || String(dbError)
        });
        return;
    }

    if (!businessResult.valid) {
        item.errors = businessResult.errors;

        log("LAYER2_VALIDATION_FAILED", {
            message_id: item.message_id,
            attempt: attemptLabel,
            errors: businessResult.errors
        });

        if (isFinalAttempt) {
            item.status = NEWSLETTER_STATUS.FAILED;
            item.needsRetry = false;
        } else {
            item.status = NEWSLETTER_STATUS.PROCESSING;
            item.needsRetry = true;
        }
        return;
    }

    // Both validation layers passed
    item.validatedOutput = structuralResult.data;
    item.errors = [];
    item.needsRetry = false;
    item.status = NEWSLETTER_STATUS.COMPLETED;

    log("LAYER2_VALIDATION_PASSED", {
        message_id: item.message_id,
        attempt: attemptLabel,
        sectionsCount: structuralResult.data.sections.length
    });
}

/**
 * End-to-end newsletter intelligence processing pipeline:
 *
 * 1. Pre-processing (transactional): Atomically claim pending unprocessed
 *    newsletters (status: "pending" -> "processing" via FOR UPDATE SKIP LOCKED)
 *    and load all canonical labels.
 * 2. Initial Gemini analysis pass + Layer 1 & Layer 2 validation.
 * 3. Controlled retry loop (max 3 retries by default): resend original input,
 *    catalogue, previous invalid response, and exact validation errors only for
 *    items with retryable Gemini/validation errors (never for DB outages).
 * 4. Transactional finalization:
 *    - Completed items: persist Labels, ResourceLabels, set isProcessed = true
 *      and status = "completed".
 *    - Failed items: update status = "failed" while keeping isProcessed = false.
 */
function createDefaultVerboseLogger() {
    return (event, payload) => {
        const ts = new Date().toISOString();
        if (event === "GEMINI_RESPONSE_RECEIVED") {
            console.log(
                `[${ts}] [Pipeline] ${event} | message_id=${payload.message_id} | ${payload.attempt} | ${payload.durationMs}ms | ${payload.responseLength} chars`
            );
            return;
        }
        console.log(`[${ts}] [Pipeline] ${event}`, JSON.stringify(payload));
    };
}

async function processUnprocessedNewsletters(options = {}) {
    const {
        limit,
        messageIds,
        includeFailed = false,
        maxRetries: maxRetriesOption,
        delayMs: delayMsOption,
        verbose = false,
        onEvent = null,
        // Dependency injection hooks (useful for testing)
        prepareBatchFn = prepareNewsletterBatch,
        fetchCatalogueFn = fetchLabelCatalogue,
        analyzeFn = analyzeNewsletter,
        validateStructureFn = validateStructure,
        processLabelAnalysisFn = processLabelAnalysis,
        validateBusinessFn = validateBusiness,
        persistSingleFn = persistNewsletterAnalysis,
        markFailedFn = markNewsletterFailed,
        resetPendingOwnedFn = resetNewsletterToPendingOwned
    } = options;

    const log =
        typeof onEvent === "function"
            ? onEvent
            : verbose
                ? createDefaultVerboseLogger()
                : () => {};

    const maxRetries = resolveMaxRetries(maxRetriesOption);
    const delayMs = resolveDelayMs(delayMsOption);

    // Step 1: Pre-processing (atomic transactional claim + label catalogue load)
    const { availableLabels: initialLabels, newsletters } = await prepareBatchFn({
        limit,
        messageIds,
        includeFailed
    });

    log("PREPROCESSING_COMPLETE", {
        availableLabelsCount: initialLabels.length,
        claimedCount: newsletters.length,
        claimedNewsletters: newsletters.map((nl) => ({
            message_id: nl.message_id,
            resource_id: nl.resource_id,
            contentLength: (nl.newsletter_content || "").length,
            preview: (nl.newsletter_content || "")
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 140)
        }))
    });

    if (newsletters.length === 0) {
        return {
            total: 0,
            completedCount: 0,
            failedCount: 0,
            maxRetries,
            items: []
        };
    }

    // Step 2: Track claimed items (already "processing" in PostgreSQL)
    const trackedItems = createNewsletterTrackingItems(newsletters);
    let currentAvailableLabels = initialLabels;

    // Step 3: Initial analysis pass (attempt 1, retryCount = 0)
    for (let i = 0; i < trackedItems.length; i++) {
        const item = trackedItems[i];

        await evaluateSingleNewsletter({
            item,
            availableLabels: currentAvailableLabels,
            retryContext: null,
            isFinalAttempt: maxRetries === 0,
            analyzeFn,
            validateStructureFn,
            processLabelAnalysisFn,
            validateBusinessFn,
            log
        });

        if (delayMs > 0 && i < trackedItems.length - 1) {
            await sleep(delayMs);
        }
    }

    // Step 4: Controlled retry loop (up to maxRetries = 3)
    for (let retry = 1; retry <= maxRetries; retry++) {
        const retryQueue = trackedItems.filter(
            (item) => item.needsRetry && item.status !== NEWSLETTER_STATUS.FAILED
        );

        if (retryQueue.length === 0) {
            break;
        }

        log("RETRY_ROUND_START", {
            retry,
            maxRetries,
            queueLength: retryQueue.length,
            messageIds: retryQueue.map((item) => item.message_id)
        });

        // Refresh canonical label catalogue inside a read transaction before retry pass
        try {
            const refreshedCatalogue = await fetchCatalogueFn();
            currentAvailableLabels = refreshedCatalogue.availableLabels;
        } catch (dbError) {
            log("CATALOGUE_REFRESH_DB_ERROR", {
                retry,
                error: dbError.message || String(dbError)
            });

            for (const item of retryQueue) {
                item.status = NEWSLETTER_STATUS.FAILED;
                item.needsRetry = false;
                item.errors = [
                    ...item.errors,
                    {
                        layer: "DATABASE",
                        path: "$",
                        code: "CATALOGUE_REFRESH_DB_ERROR",
                        message:
                            dbError.message ||
                            "Database error occurred while refreshing label catalogue."
                    }
                ];
            }
            break;
        }

        for (let i = 0; i < retryQueue.length; i++) {
            const item = retryQueue[i];
            item.retryCount = retry;

            const retryContext = {
                retry_attempt: retry,
                previous_response: item.lastResponse,
                validation_errors: item.errors
            };

            await evaluateSingleNewsletter({
                item,
                availableLabels: currentAvailableLabels,
                retryContext,
                isFinalAttempt: retry >= maxRetries,
                analyzeFn,
                validateStructureFn,
                processLabelAnalysisFn,
                validateBusinessFn,
                log
            });

            if (delayMs > 0 && i < retryQueue.length - 1) {
                await sleep(delayMs);
            }
        }
    }

    // Step 5: Transactional DB persistence for completed items and status="failed" for failed items
    log("PERSISTENCE_START", {
        completedCount: trackedItems.filter(
            (item) => item.status === NEWSLETTER_STATUS.COMPLETED
        ).length,
        failedCount: trackedItems.filter(
            (item) => item.status === NEWSLETTER_STATUS.FAILED
        ).length
    });

    await persistBatchResults(trackedItems, {
        persistSingle: persistSingleFn,
        markFailed: markFailedFn,
        resetPendingOwned: resetPendingOwnedFn
    });

    const completedCount = trackedItems.filter(
        (item) => item.status === NEWSLETTER_STATUS.COMPLETED
    ).length;
    const failedCount = trackedItems.filter(
        (item) => item.status === NEWSLETTER_STATUS.FAILED
    ).length;

    log("PERSISTENCE_COMPLETE", {
        completedCount,
        failedCount
    });

    return {
        total: trackedItems.length,
        completedCount,
        failedCount,
        maxRetries,
        items: trackedItems.map((item) => ({
            message_id: item.message_id,
            resource_id: item.resource_id,
            status: item.status,
            attempts: item.attempts,
            retryCount: item.retryCount,
            errors: item.errors,
            persistenceResult: item.persistenceResult,
            ...(item.status === NEWSLETTER_STATUS.FAILED
                ? { lastResponse: item.lastResponse }
                : {})
        }))
    };
}

module.exports = {
    DEFAULT_MAX_RETRIES,
    NEWSLETTER_STATUS,
    processUnprocessedNewsletters
};
