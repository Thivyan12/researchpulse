const analyzeNewsletter = require("../analyzeNewsletter");
const {
    NEWSLETTER_STATUS,
    prepareNewsletterBatch,
    fetchLabelCatalogue,
    createNewsletterTrackingItems
} = require("../preprocessing/prepareNewsletterBatch");
const { validateStructure } = require("../validation/structuralValidator");
const { validateBusiness } = require("../validation/businessValidator");
const {
    persistNewsletterAnalysis,
    markNewsletterFailed,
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
    validateBusinessFn
}) {
    item.status = NEWSLETTER_STATUS.PROCESSING;
    item.needsRetry = false;
    item.attempts += 1;

    let rawResponse;

    try {
        rawResponse = await analyzeFn({
            message_id: item.message_id,
            resource_id: item.resource_id,
            available_labels: availableLabels,
            newsletter_content: item.newsletter_content,
            retry_context: retryContext
        });
    } catch (apiError) {
        item.errors = [
            {
                layer: "AI_API",
                path: "$",
                code: "GEMINI_API_ERROR",
                message: apiError.message || "Gemini API call failed."
            }
        ];

        if (isFinalAttempt) {
            item.status = NEWSLETTER_STATUS.FAILED;
            item.needsRetry = false;
        } else {
            item.status = NEWSLETTER_STATUS.PROCESSING;
            item.needsRetry = true;
        }
        return;
    }

    item.lastResponse = rawResponse;

    // Layer 1: Structural Validation
    const structuralResult = validateStructureFn(rawResponse);

    if (!structuralResult.valid) {
        item.errors = structuralResult.errors;

        if (isFinalAttempt) {
            item.status = NEWSLETTER_STATUS.FAILED;
            item.needsRetry = false;
        } else {
            item.status = NEWSLETTER_STATUS.PROCESSING;
            item.needsRetry = true;
        }
        return;
    }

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
        return;
    }

    if (!businessResult.valid) {
        item.errors = businessResult.errors;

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
async function processUnprocessedNewsletters(options = {}) {
    const {
        limit,
        messageIds,
        maxRetries: maxRetriesOption,
        delayMs: delayMsOption,
        // Dependency injection hooks (useful for testing)
        prepareBatchFn = prepareNewsletterBatch,
        fetchCatalogueFn = fetchLabelCatalogue,
        analyzeFn = analyzeNewsletter,
        validateStructureFn = validateStructure,
        validateBusinessFn = validateBusiness,
        persistSingleFn = persistNewsletterAnalysis,
        markFailedFn = markNewsletterFailed
    } = options;

    const maxRetries = resolveMaxRetries(maxRetriesOption);
    const delayMs = resolveDelayMs(delayMsOption);

    // Step 1: Pre-processing (atomic transactional claim + label catalogue load)
    const { availableLabels: initialLabels, newsletters } = await prepareBatchFn({
        limit,
        messageIds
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
            validateBusinessFn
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

        // Refresh canonical label catalogue inside a read transaction before retry pass
        try {
            const refreshedCatalogue = await fetchCatalogueFn();
            currentAvailableLabels = refreshedCatalogue.availableLabels;
        } catch (dbError) {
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
                validateBusinessFn
            });

            if (delayMs > 0 && i < retryQueue.length - 1) {
                await sleep(delayMs);
            }
        }
    }

    // Step 5: Transactional DB persistence for completed items and status="failed" for failed items
    await persistBatchResults(trackedItems, {
        persistSingle: persistSingleFn,
        markFailed: markFailedFn
    });

    const completedCount = trackedItems.filter(
        (item) => item.status === NEWSLETTER_STATUS.COMPLETED
    ).length;
    const failedCount = trackedItems.filter(
        (item) => item.status === NEWSLETTER_STATUS.FAILED
    ).length;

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
