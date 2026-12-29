const {
    EMBEDDING_MODEL,
    EMBEDDING_DIMENSIONS,
    TEMPORARY_LABEL_SIMILARITY_THRESHOLD
} = require("../config/gemini");
const { generateLabelEmbedding } = require("../embedding/embeddingService");
const {
    findSimilarPersistentLabels,
    verifyPersistentLabel
} = require("./labelSimilarityService");
const { createTemporaryLabelCatalogue } = require("./temporaryLabelCatalogue");
const {
    analyzeProposedLabel,
    validateLabelAnalysisResponse
} = require("./labelAnalysisService");
const { normalizeText } = require("../validation/businessValidator");

const TASK_STATUS = Object.freeze({
    PENDING: "PENDING",
    COMPLETED: "COMPLETED",
    FAILED: "FAILED"
});

/**
 * Build the ordered, function-scoped list of label-processing tasks for all
 * original CREATE labels in a newsletter analysis payload.
 * Original REUSE labels are intentionally untouched.
 */
function buildLabelProcessingTasks(analysis) {
    const tasks = [];

    if (!analysis || !Array.isArray(analysis.sections)) {
        return tasks;
    }

    analysis.sections.forEach((section, sectionIndex) => {
        if (!Array.isArray(section.labels)) return;

        section.labels.forEach((label, labelIndex) => {
            if (label.decision !== "CREATE") return;

            tasks.push({
                sectionIndex,
                labelIndex,
                originalLabelName: label.label_name,
                originalLabelDescription: label.label_description,
                developmentDirection: section.development_direction,
                status: TASK_STATUS.PENDING,
                outcome: null,
                error: null
            });
        });
    });

    return tasks;
}

/**
 * Verify that the target label object in the original newsletter analysis
 * payload still matches the task's original identity snapshot before reading
 * or mutating it.
 */
function resolveAndVerifyTargetLabel(analysis, task) {
    const section = analysis.sections?.[task.sectionIndex];
    const targetLabel = section?.labels?.[task.labelIndex];

    if (!targetLabel) {
        throw new Error(
            `Target label at section[${task.sectionIndex}].labels[${task.labelIndex}] no longer exists.`
        );
    }

    if (
        targetLabel.decision !== "CREATE" ||
        targetLabel.label_name !== task.originalLabelName ||
        targetLabel.label_description !== task.originalLabelDescription
    ) {
        throw new Error(
            `Target label identity mismatch at section[${task.sectionIndex}].labels[${task.labelIndex}]: snapshot does not match original proposed label "${task.originalLabelName}".`
        );
    }

    return targetLabel;
}

/**
 * Context-aware sequential label analysis for a single newsletter.
 *
 * Operates between Layer 1 structural validation and Layer 2 business validation:
 * 1. Creates a function-scoped task tracker for original CREATE labels.
 * 2. Initializes an isolated newsletter-scoped temporary catalogue.
 * 3. Processes each CREATE label sequentially so approved CREATE labels become
 *    available in the temporary catalogue for subsequent labels in the same newsletter.
 * 4. Mutates the original newsletter analysis payload in place while preserving
 *    exact sectionIndex/labelIndex identity and original confidence.
 * 5. Retains generated embeddings in a newsletter-scoped map for transactional
 *    persistence (without writing to PostgreSQL during label analysis).
 * 6. On any failure, marks the failing task FAILED, stops immediately, discards
 *    the temporary catalogue, and returns completed=false.
 */
async function processLabelAnalysis(analysis, options = {}) {
    const {
        similarityThreshold = TEMPORARY_LABEL_SIMILARITY_THRESHOLD,
        persistentLimit = 5,
        embeddingModel = EMBEDDING_MODEL,
        embeddingDimensions = EMBEDDING_DIMENSIONS,
        log = () => {},
        // Dependency injection hooks for testing
        generateEmbeddingFn = generateLabelEmbedding,
        findSimilarPersistentLabelsFn = findSimilarPersistentLabels,
        verifyPersistentLabelFn = verifyPersistentLabel,
        analyzeProposedLabelFn = analyzeProposedLabel
    } = options;

    const labelProcessingTasks = buildLabelProcessingTasks(analysis);

    if (labelProcessingTasks.length === 0) {
        log("LABEL_ANALYSIS_SKIPPED", {
            message_id: analysis.message_id,
            reason: "No CREATE labels to analyse."
        });

        return {
            completed: true,
            tasks: [],
            failedTask: null,
            error: null,
            embeddingsByNormalizedName: new Map()
        };
    }

    log("LABEL_ANALYSIS_START", {
        message_id: analysis.message_id,
        createTaskCount: labelProcessingTasks.length
    });

    // Newsletter-scoped temporary catalogue & embedding map (never shared across newsletters)
    const temporaryCatalogue = createTemporaryLabelCatalogue({
        similarityThreshold,
        embeddingModel,
        embeddingDimensions
    });
    const embeddingsByNormalizedName = new Map();

    for (let taskIdx = 0; taskIdx < labelProcessingTasks.length; taskIdx++) {
        const task = labelProcessingTasks[taskIdx];

        try {
            // Confirm target identity before starting work
            resolveAndVerifyTargetLabel(analysis, task);

            // Step 1: Generate embedding for proposed CREATE label
            const embeddingResult = await generateEmbeddingFn({
                label_name: task.originalLabelName,
                label_description: task.originalLabelDescription
            });

            if (
                !embeddingResult ||
                !Array.isArray(embeddingResult.embedding) ||
                embeddingResult.embedding.length === 0
            ) {
                throw new Error("Embedding service returned an invalid embedding result.");
            }

            const activeModel = embeddingResult.embeddingModel || embeddingModel;
            const activeDimensions =
                embeddingResult.embeddingDimensions || embeddingDimensions;

            // Step 2: Retrieve Top 5 persistent canonical candidates via pgvector + HNSW
            const persistentCandidates = await findSimilarPersistentLabelsFn({
                embedding: embeddingResult.embedding,
                embeddingModel: activeModel,
                embeddingDimensions: activeDimensions,
                limit: persistentLimit
            });

            // Step 3: Search newsletter-scoped temporary catalogue (cosine similarity >= threshold)
            const temporaryCandidates = temporaryCatalogue.search(
                embeddingResult.embedding,
                {
                    embeddingModel: activeModel,
                    embeddingDimensions: activeDimensions,
                    threshold: similarityThreshold
                }
            );

            // Step 4: Combine persistent + qualifying temporary candidates
            const combinedCandidates = [
                ...persistentCandidates,
                ...temporaryCandidates
            ];

            // Step 5: Send proposed label + candidates to dedicated label-analysis Gemini
            const rawResponse = await analyzeProposedLabelFn({
                proposed_label: {
                    label_name: task.originalLabelName,
                    label_description: task.originalLabelDescription
                },
                development_direction: task.developmentDirection,
                candidates: combinedCandidates
            });

            // Step 6: Independently validate Gemini response against exact supplied candidates
            const validation = validateLabelAnalysisResponse(
                rawResponse,
                combinedCandidates
            );

            if (!validation.valid) {
                throw new Error(
                    `Invalid label-analysis Gemini response: ${validation.errors.join(" | ")}`
                );
            }

            const decision = validation.data;

            // Re-verify target snapshot right before mutating the original payload
            const targetLabel = resolveAndVerifyTargetLabel(analysis, task);

            // Step 7: Apply one of the three valid outcomes
            if (
                decision.decision === "REUSE" &&
                decision.matched_candidate_source === "PERSISTENT"
            ) {
                // Case A: REUSE a persistent canonical label (independently verify in DB)
                const dbVerification = await verifyPersistentLabelFn({
                    labelId: decision.matched_label_id,
                    labelName: decision.matched_label_name,
                    labelDescription: decision.matched_label_description
                });

                if (!dbVerification.valid) {
                    throw new Error(
                        dbVerification.reason ||
                            `Persistent canonical label ${decision.matched_label_id} failed verification.`
                    );
                }

                targetLabel.decision = "REUSE";
                targetLabel.label_id = decision.matched_label_id;
                targetLabel.label_name = decision.matched_label_name;
                targetLabel.label_description = decision.matched_label_description;
                // targetLabel.confidence preserved intact

                task.outcome = {
                    type: "PERSISTENT_REUSE",
                    matched_label_id: decision.matched_label_id,
                    matched_label_name: decision.matched_label_name,
                    reason: decision.reason
                };
            } else if (
                decision.decision === "REUSE" &&
                decision.matched_candidate_source === "TEMPORARY"
            ) {
                // Case B: REUSE an earlier temporary CREATE label in the same newsletter
                const tempEntry = temporaryCatalogue.getByTemporaryId(
                    decision.matched_candidate_reference
                );

                if (!tempEntry) {
                    throw new Error(
                        `Temporary candidate reference "${decision.matched_candidate_reference}" does not exist in the current newsletter's temporary catalogue.`
                    );
                }

                if (
                    tempEntry.label_name !== decision.matched_label_name ||
                    tempEntry.label_description !== decision.matched_label_description
                ) {
                    throw new Error(
                        `Temporary candidate "${decision.matched_candidate_reference}" metadata mismatch.`
                    );
                }

                // Keep decision="CREATE" and label_id=null, normalized to the earlier canonical proposed text.
                // Persistence will deduplicate both occurrences into one canonical Label row & reuse its embedding.
                targetLabel.decision = "CREATE";
                targetLabel.label_id = null;
                targetLabel.label_name = tempEntry.label_name;
                targetLabel.label_description = tempEntry.label_description;
                // targetLabel.confidence preserved intact

                task.outcome = {
                    type: "TEMPORARY_REUSE",
                    temporary_id: tempEntry.temporary_id,
                    originating_task: tempEntry.originating_task,
                    normalized_label_name: tempEntry.label_name,
                    reason: decision.reason
                };
            } else if (decision.decision === "CREATE") {
                // Case C: Approved genuinely new canonical label -> add to temporary catalogue
                const addedEntry = temporaryCatalogue.addEntry({
                    label_name: targetLabel.label_name,
                    label_description: targetLabel.label_description,
                    embedding: embeddingResult.embedding,
                    embedding_model: activeModel,
                    embedding_dimensions: activeDimensions,
                    originating_task: {
                        sectionIndex: task.sectionIndex,
                        labelIndex: task.labelIndex
                    }
                });

                const normalizedKey = normalizeText(addedEntry.label_name);
                if (!embeddingsByNormalizedName.has(normalizedKey)) {
                    embeddingsByNormalizedName.set(normalizedKey, {
                        embedding: addedEntry.embedding,
                        embeddingModel: addedEntry.embedding_model,
                        embeddingDimensions: addedEntry.embedding_dimensions,
                        temporaryId: addedEntry.temporary_id,
                        labelName: addedEntry.label_name,
                        labelDescription: addedEntry.label_description
                    });
                }

                task.outcome = {
                    type: "CREATE",
                    temporary_id: addedEntry.temporary_id,
                    label_name: addedEntry.label_name,
                    reason: decision.reason
                };
            } else {
                throw new Error(
                    `Unsupported label analysis decision: ${decision.decision}`
                );
            }

            task.status = TASK_STATUS.COMPLETED;

            log("LABEL_ANALYSIS_TASK_COMPLETED", {
                message_id: analysis.message_id,
                taskIndex: taskIdx,
                sectionIndex: task.sectionIndex,
                labelIndex: task.labelIndex,
                originalLabelName: task.originalLabelName,
                outcome: task.outcome
            });
        } catch (err) {
            task.status = TASK_STATUS.FAILED;
            task.error = err.message || String(err);

            log("LABEL_ANALYSIS_TASK_FAILED", {
                message_id: analysis.message_id,
                taskIndex: taskIdx,
                sectionIndex: task.sectionIndex,
                labelIndex: task.labelIndex,
                originalLabelName: task.originalLabelName,
                error: task.error
            });

            // Stop immediately on any task failure; discard temporary catalogue & embeddings
            return {
                completed: false,
                tasks: labelProcessingTasks,
                failedTask: task,
                error: task.error,
                embeddingsByNormalizedName: new Map()
            };
        }
    }

    const allTasksCompleted = labelProcessingTasks.every(
        (task) => task.status === TASK_STATUS.COMPLETED
    );

    log("LABEL_ANALYSIS_COMPLETED", {
        message_id: analysis.message_id,
        completedCount: labelProcessingTasks.length,
        temporaryCatalogueSize: temporaryCatalogue.size()
    });

    return {
        completed: allTasksCompleted,
        tasks: labelProcessingTasks,
        failedTask: null,
        error: null,
        embeddingsByNormalizedName
    };
}

module.exports = {
    TASK_STATUS,
    buildLabelProcessingTasks,
    processLabelAnalysis
};
