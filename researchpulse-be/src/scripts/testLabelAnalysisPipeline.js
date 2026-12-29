const assert = require("assert");

const {
    cosineSimilarity,
    createTemporaryLabelCatalogue
} = require("../ai/labelAnalysis/temporaryLabelCatalogue");
const {
    validateLabelAnalysisResponse
} = require("../ai/labelAnalysis/labelAnalysisService");
const {
    TASK_STATUS,
    processLabelAnalysis
} = require("../ai/labelAnalysis/processLabelAnalysis");
const {
    NEWSLETTER_STATUS,
    processUnprocessedNewsletters
} = require("../ai/pipeline/processNewsletters");
const {
    validateBusinessAgainstContext
} = require("../ai/validation/businessValidator");
const {
    persistNewsletterAnalysis,
    resetNewsletterToPendingOwned
} = require("../ai/persistence/persistNewsletterAnalysis");

const TEST_DIMS = 4;
const TEST_MODEL = "gemini-embedding-001";

function unitVec(a, b, c, d) {
    const norm = Math.sqrt(a * a + b * b + c * c + d * d);
    return [a / norm, b / norm, c / norm, d / norm];
}

// Helper creating deterministic vectors with known cosine similarities:
// V_BASE = [1, 0, 0, 0]
// cos(V_BASE, [x, sqrt(1-x^2), 0, 0]) === x
const V_BASE = [1, 0, 0, 0];
const V_SIM_090 = [0.9, Math.sqrt(1 - 0.9 * 0.9), 0, 0];
const V_SIM_075 = [0.75, Math.sqrt(1 - 0.75 * 0.75), 0, 0];
const V_SIM_074 = [0.74, Math.sqrt(1 - 0.74 * 0.74), 0, 0];
const V_ORTHOGONAL_B = [0, 1, 0, 0];
const V_ORTHOGONAL_C = [0, 0, 1, 0];
const V_ORTHOGONAL_D = [0, 0, 0, 1];

let passed = 0;

async function runTest(name, fn) {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
}

function makeFakeTransactionalDb(initialLabels = []) {
    const labels = initialLabels.map((l) => ({ ...l }));
    const embeddingUpdates = [];
    const resourceLabels = [];
    const sourceUpdates = [];
    let nextLabelId =
        labels.reduce((max, l) => Math.max(max, l.id), 0) + 1;

    const db = {
        $transaction: async (callback) => {
            const tx = {
                sourceContent: {
                    findUnique: async ({ where }) => ({
                        id: 1,
                        messageId: where.messageId,
                        resourceId: 2,
                        isProcessed: false,
                        status: "processing",
                        processingToken: "tok_owner_1"
                    }),
                    update: async ({ where, data }) => {
                        sourceUpdates.push({ where, data });
                        return { messageId: where.messageId, ...data };
                    },
                    updateMany: async ({ where, data }) => {
                        sourceUpdates.push({ where, data });
                        const matchesOwner =
                            !where.processingToken ||
                            where.processingToken === "tok_owner_1";
                        return { count: matchesOwner ? 1 : 0 };
                    }
                },
                label: {
                    findUnique: async ({ where }) =>
                        labels.find((l) => l.id === where.id) || null,
                    findFirst: async ({ where }) => {
                        const target = where?.name?.equals?.toLowerCase();
                        return (
                            labels.find((l) => l.name.toLowerCase() === target) ||
                            null
                        );
                    },
                    upsert: async ({ where, create }) => {
                        const existing = labels.find((l) => l.name === where.name);
                        if (existing) return existing;
                        const created = {
                            id: nextLabelId++,
                            name: create.name,
                            description: create.description
                        };
                        labels.push(created);
                        return created;
                    }
                },
                resourceLabel: {
                    upsert: async ({ create }) => {
                        resourceLabels.push(create);
                        return create;
                    }
                },
                $executeRaw: async (strings, ...values) => {
                    embeddingUpdates.push({ sql: strings.join("?"), values });
                    return 1;
                }
            };
            return callback(tx);
        }
    };

    return { db, labels, embeddingUpdates, resourceLabels, sourceUpdates };
}

async function main() {
    // =========================================================================
    // TEST 1: PERSISTENT REUSE
    // =========================================================================
    await runTest("Test 1: Persistent REUSE updates original label and reuses canonical label in persistence", async () => {
        const analysis = {
            message_id: "MSG_T1",
            resource_id: 2,
            sections: [
                {
                    field: "Artificial Intelligence",
                    domain: "Large Language Models",
                    core_concept: "Speculative decoding",
                    development_direction: "Accelerating LLM inference speed.",
                    labels: [
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: "Fast LLM Inference",
                            label_description: "Speeding up LLM generation latency.",
                            confidence: "0.94"
                        }
                    ]
                }
            ]
        };

        const canonical = {
            id: 12,
            name: "LLM Inference Optimization",
            description:
                "Techniques for improving the speed and computational efficiency of large language model inference."
        };

        const result = await processLabelAnalysis(analysis, {
            embeddingModel: TEST_MODEL,
            embeddingDimensions: TEST_DIMS,
            generateEmbeddingFn: async () => ({
                embedding: V_BASE,
                embeddingModel: TEST_MODEL,
                embeddingDimensions: TEST_DIMS
            }),
            findSimilarPersistentLabelsFn: async () => [
                {
                    candidate_reference: "PERSISTENT_12",
                    candidate_source: "PERSISTENT",
                    label_id: 12,
                    label_name: canonical.name,
                    label_description: canonical.description,
                    similarity: 0.93
                }
            ],
            verifyPersistentLabelFn: async ({ labelId, labelName, labelDescription }) => ({
                valid:
                    labelId === 12 &&
                    labelName === canonical.name &&
                    labelDescription === canonical.description
            }),
            analyzeProposedLabelFn: async () =>
                JSON.stringify({
                    decision: "REUSE",
                    matched_candidate_reference: "PERSISTENT_12",
                    matched_candidate_source: "PERSISTENT",
                    matched_label_id: 12,
                    matched_label_name: canonical.name,
                    matched_label_description: canonical.description,
                    reason: "Semantically equivalent development direction."
                })
        });

        assert.strictEqual(result.completed, true);
        assert.strictEqual(result.tasks[0].status, TASK_STATUS.COMPLETED);

        const updatedLabel = analysis.sections[0].labels[0];
        assert.strictEqual(updatedLabel.decision, "REUSE");
        assert.strictEqual(updatedLabel.label_id, 12);
        assert.strictEqual(updatedLabel.label_name, canonical.name);
        assert.strictEqual(updatedLabel.label_description, canonical.description);
        assert.strictEqual(updatedLabel.confidence, "0.94"); // preserved!

        // Persistence reuses canonical label without creating a new one
        const { db, labels, embeddingUpdates, resourceLabels } = makeFakeTransactionalDb([canonical]);
        const persisted = await persistNewsletterAnalysis(
            {
                message_id: "MSG_T1",
                resource_id: 2,
                processing_token: "tok_owner_1",
                status: NEWSLETTER_STATUS.COMPLETED,
                validatedOutput: analysis,
                labelEmbeddings: result.embeddingsByNormalizedName
            },
            db
        );

        assert.strictEqual(labels.length, 1);
        assert.strictEqual(persisted.createdLabels.length, 0);
        assert.deepStrictEqual(persisted.reusedLabelIds, [12]);
        assert.strictEqual(embeddingUpdates.length, 0);
        assert.strictEqual(resourceLabels[0].labelId, 12);
        assert.strictEqual(resourceLabels[0].occurrenceCount, 1);
    });

    // =========================================================================
    // TEST 2: NEW CREATE
    // =========================================================================
    await runTest("Test 2: New CREATE retains label, adds to temporary catalogue, and persists embedding", async () => {
        const analysis = {
            message_id: "MSG_T2",
            resource_id: 2,
            sections: [
                {
                    field: "Artificial Intelligence",
                    domain: "Generative AI",
                    core_concept: "Editable 3D scenes",
                    development_direction: "Code-generated editable 3D scenes.",
                    labels: [
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: "AI-Assisted 3D Scene Generation",
                            label_description: "Generating editable 3D scenes via code and physics.",
                            confidence: "0.96"
                        }
                    ]
                }
            ]
        };

        const result = await processLabelAnalysis(analysis, {
            embeddingModel: TEST_MODEL,
            embeddingDimensions: TEST_DIMS,
            generateEmbeddingFn: async () => ({
                embedding: V_BASE,
                embeddingModel: TEST_MODEL,
                embeddingDimensions: TEST_DIMS
            }),
            findSimilarPersistentLabelsFn: async () => [],
            analyzeProposedLabelFn: async () =>
                JSON.stringify({
                    decision: "CREATE",
                    matched_candidate_reference: null,
                    matched_candidate_source: null,
                    matched_label_id: null,
                    matched_label_name: null,
                    matched_label_description: null,
                    reason: "Distinct technological development direction."
                })
        });

        assert.strictEqual(result.completed, true);
        assert.strictEqual(analysis.sections[0].labels[0].decision, "CREATE");
        assert.strictEqual(analysis.sections[0].labels[0].label_id, null);
        assert.strictEqual(analysis.sections[0].labels[0].confidence, "0.96");
        assert.strictEqual(result.embeddingsByNormalizedName.size, 1);

        const { db, labels, embeddingUpdates } = makeFakeTransactionalDb([]);
        const persisted = await persistNewsletterAnalysis(
            {
                message_id: "MSG_T2",
                resource_id: 2,
                processing_token: "tok_owner_1",
                status: NEWSLETTER_STATUS.COMPLETED,
                validatedOutput: analysis,
                labelEmbeddings: result.embeddingsByNormalizedName
            },
            db
        );

        assert.strictEqual(labels.length, 1);
        assert.strictEqual(persisted.createdLabels.length, 1);
        assert.strictEqual(embeddingUpdates.length, 1);
        assert.strictEqual(embeddingUpdates[0].values[1], TEST_MODEL);
        assert.strictEqual(embeddingUpdates[0].values[2], TEST_DIMS);
    });

    // =========================================================================
    // TEST 3: TEMPORARY CATALOGUE RETRIEVAL
    // =========================================================================
    await runTest("Test 3: Temporary catalogue retrieval passes Section 1 Label 1 as candidate to Section 1 Label 2", async () => {
        const candidatesSeenPerCall = [];
        const analysis = {
            message_id: "MSG_T3",
            resource_id: 2,
            sections: [
                {
                    field: "AI",
                    domain: "LLMs",
                    core_concept: "Inference optimization",
                    development_direction: "Reducing inference compute cost.",
                    labels: [
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: "Efficient LLM Inference",
                            label_description: "Reducing compute overhead during LLM inference.",
                            confidence: "0.95"
                        },
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: "Low-Latency Token Decoding",
                            label_description: "Lowering token generation latency in LLMs.",
                            confidence: "0.91"
                        }
                    ]
                }
            ]
        };

        let call = 0;
        const result = await processLabelAnalysis(analysis, {
            embeddingModel: TEST_MODEL,
            embeddingDimensions: TEST_DIMS,
            generateEmbeddingFn: async () => {
                call += 1;
                return {
                    embedding: call === 1 ? V_BASE : V_SIM_090,
                    embeddingModel: TEST_MODEL,
                    embeddingDimensions: TEST_DIMS
                };
            },
            findSimilarPersistentLabelsFn: async () => [],
            analyzeProposedLabelFn: async ({ candidates }) => {
                candidatesSeenPerCall.push(candidates);
                return JSON.stringify({
                    decision: "CREATE",
                    matched_candidate_reference: null,
                    matched_candidate_source: null,
                    matched_label_id: null,
                    matched_label_name: null,
                    matched_label_description: null,
                    reason: "Distinct."
                });
            }
        });

        assert.strictEqual(result.completed, true);
        assert.strictEqual(candidatesSeenPerCall[0].length, 0);
        assert.strictEqual(candidatesSeenPerCall[1].length, 1);
        assert.strictEqual(candidatesSeenPerCall[1][0].candidate_reference, "TEMP_LABEL_001");
        assert.strictEqual(candidatesSeenPerCall[1][0].candidate_source, "TEMPORARY");
        assert.strictEqual(candidatesSeenPerCall[1][0].label_id, null);
        assert.strictEqual(candidatesSeenPerCall[1][0].label_name, "Efficient LLM Inference");
        assert.ok(candidatesSeenPerCall[1][0].similarity >= 0.89);
    });

    // =========================================================================
    // TEST 4 & TEST 15: TEMPORARY REUSE & PERSISTENCE DEDUPLICATION
    // =========================================================================
    await runTest("Test 4 & 15: Temporary REUSE normalizes later CREATE label, passes Layer 2, and persists only ONE canonical label + ONE embedding", async () => {
        const analysis = {
            message_id: "MSG_T4",
            resource_id: 2,
            sections: [
                {
                    field: "AI",
                    domain: "LLMs",
                    core_concept: "KV cache pruning",
                    development_direction: "Reducing inference overhead.",
                    labels: [
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: "Efficient LLM Inference",
                            label_description: "Reducing computational overhead during LLM inference.",
                            confidence: "0.95"
                        }
                    ]
                },
                {
                    field: "AI",
                    domain: "LLMs",
                    core_concept: "Speculative decoding",
                    development_direction: "Lowering LLM inference cost.",
                    labels: [
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: "Optimized LLM Inference",
                            label_description: "Improving inference efficiency and reducing cost.",
                            confidence: "0.92"
                        }
                    ]
                }
            ]
        };

        let embedCalls = 0;
        const labelResult = await processLabelAnalysis(analysis, {
            embeddingModel: TEST_MODEL,
            embeddingDimensions: TEST_DIMS,
            generateEmbeddingFn: async () => {
                embedCalls += 1;
                return {
                    embedding: embedCalls === 1 ? V_BASE : V_SIM_090,
                    embeddingModel: TEST_MODEL,
                    embeddingDimensions: TEST_DIMS
                };
            },
            findSimilarPersistentLabelsFn: async () => [],
            analyzeProposedLabelFn: async ({ candidates }) => {
                if (candidates.length === 0) {
                    return JSON.stringify({
                        decision: "CREATE",
                        matched_candidate_reference: null,
                        matched_candidate_source: null,
                        matched_label_id: null,
                        matched_label_name: null,
                        matched_label_description: null,
                        reason: "New direction."
                    });
                }
                const temp = candidates[0];
                return JSON.stringify({
                    decision: "REUSE",
                    matched_candidate_reference: temp.candidate_reference,
                    matched_candidate_source: "TEMPORARY",
                    matched_label_id: null,
                    matched_label_name: temp.label_name,
                    matched_label_description: temp.label_description,
                    reason: "Same underlying development direction as earlier section."
                });
            }
        });

        assert.strictEqual(labelResult.completed, true);

        // Both remain CREATE with label_id=null and identical canonical text
        const l1 = analysis.sections[0].labels[0];
        const l2 = analysis.sections[1].labels[0];
        assert.strictEqual(l1.decision, "CREATE");
        assert.strictEqual(l2.decision, "CREATE");
        assert.strictEqual(l2.label_id, null);
        assert.strictEqual(l2.label_name, "Efficient LLM Inference");
        assert.strictEqual(
            l2.label_description,
            "Reducing computational overhead during LLM inference."
        );
        assert.strictEqual(l2.confidence, "0.92");

        // Must pass existing Layer 2 business validation cleanly!
        const l2Validation = validateBusinessAgainstContext(
            analysis,
            { message_id: "MSG_T4", resource_id: 2 },
            {
                sourceContent: {
                    id: 1,
                    messageId: "MSG_T4",
                    resourceId: 2,
                    isProcessed: false,
                    status: "processing"
                },
                resource: { id: 2, name: "Source B" },
                labels: []
            }
        );
        assert.strictEqual(l2Validation.valid, true);

        // Persistence creates ONLY ONE canonical label row, ONE embedding update, and occurrenceCount = 2
        const { db, labels, embeddingUpdates, resourceLabels } = makeFakeTransactionalDb([]);
        const persisted = await persistNewsletterAnalysis(
            {
                message_id: "MSG_T4",
                resource_id: 2,
                processing_token: "tok_owner_1",
                status: NEWSLETTER_STATUS.COMPLETED,
                validatedOutput: analysis,
                labelEmbeddings: labelResult.embeddingsByNormalizedName
            },
            db
        );

        assert.strictEqual(labels.length, 1);
        assert.strictEqual(persisted.createdLabels.length, 1);
        assert.strictEqual(embeddingUpdates.length, 1);
        assert.strictEqual(resourceLabels.length, 1);
        assert.strictEqual(resourceLabels[0].labelId, labels[0].id);
        assert.strictEqual(resourceLabels[0].occurrenceCount, 2);
    });

    // =========================================================================
    // TEST 5: SIMILARITY THRESHOLD (< 0.75, === 0.75, > 0.75)
    // =========================================================================
    await runTest("Test 5: Temporary catalogue threshold filters < 0.75 and includes === 0.75 and > 0.75", () => {
        const catalogue = createTemporaryLabelCatalogue({
            similarityThreshold: 0.75,
            embeddingModel: TEST_MODEL,
            embeddingDimensions: TEST_DIMS
        });

        catalogue.addEntry({
            label_name: "Below Threshold",
            label_description: "Desc 0.74",
            embedding: V_SIM_074,
            embedding_model: TEST_MODEL,
            embedding_dimensions: TEST_DIMS,
            originating_task: { sectionIndex: 0, labelIndex: 0 }
        });
        catalogue.addEntry({
            label_name: "Exact Threshold",
            label_description: "Desc 0.75",
            embedding: V_SIM_075,
            embedding_model: TEST_MODEL,
            embedding_dimensions: TEST_DIMS,
            originating_task: { sectionIndex: 0, labelIndex: 1 }
        });
        catalogue.addEntry({
            label_name: "Above Threshold",
            label_description: "Desc 0.90",
            embedding: V_SIM_090,
            embedding_model: TEST_MODEL,
            embedding_dimensions: TEST_DIMS,
            originating_task: { sectionIndex: 1, labelIndex: 0 }
        });

        assert.ok(Math.abs(cosineSimilarity(V_BASE, V_SIM_074) - 0.74) < 1e-6);
        assert.ok(Math.abs(cosineSimilarity(V_BASE, V_SIM_075) - 0.75) < 1e-6);
        assert.ok(Math.abs(cosineSimilarity(V_BASE, V_SIM_090) - 0.90) < 1e-6);

        const hits = catalogue.search(V_BASE);
        assert.strictEqual(hits.length, 2);
        assert.strictEqual(hits[0].label_name, "Above Threshold");
        assert.strictEqual(hits[1].label_name, "Exact Threshold");
        assert.ok(!hits.some((h) => h.label_name === "Below Threshold"));
    });

    // =========================================================================
    // TEST 6 & TEST 7: MULTIPLE SECTIONS (4 SECTIONS) & TASK IDENTITY ISOLATION
    // =========================================================================
    await runTest("Test 6 & 7: 4 sections with multiple labels update exact (sectionIndex, labelIndex) and preserve untouched REUSE labels", async () => {
        const embeddedNames = [];
        const analysis = {
            message_id: "MSG_T6",
            resource_id: 2,
            sections: [
                {
                    field: "AI",
                    domain: "LLMs",
                    core_concept: "C1",
                    development_direction: "D1",
                    labels: [
                        {
                            decision: "REUSE",
                            label_id: 1,
                            label_name: "Existing Canonical 1",
                            label_description: "Existing Desc 1",
                            confidence: "0.99"
                        },
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: "S0_L1_Create",
                            label_description: "S0 L1 Desc",
                            confidence: "0.91"
                        }
                    ]
                },
                {
                    field: "AI",
                    domain: "Robotics",
                    core_concept: "C2",
                    development_direction: "D2",
                    labels: [
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: "S1_L0_ReusePersistent",
                            label_description: "S1 L0 Desc",
                            confidence: "0.88"
                        },
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: "S1_L1_Create",
                            label_description: "S1 L1 Desc",
                            confidence: "0.87"
                        }
                    ]
                },
                {
                    field: "AI",
                    domain: "Vision",
                    core_concept: "C3",
                    development_direction: "D3",
                    labels: [
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: "S2_L0_KeepCreate",
                            label_description: "S2 L0 Desc",
                            confidence: "0.86"
                        },
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: "S2_L1_TempReuseOfS0L1",
                            label_description: "S2 L1 Desc",
                            confidence: "0.85"
                        }
                    ]
                },
                {
                    field: "AI",
                    domain: "Security",
                    core_concept: "C4",
                    development_direction: "D4",
                    labels: [
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: "S3_L0_Create",
                            label_description: "S3 L0 Desc",
                            confidence: "0.84"
                        }
                    ]
                }
            ]
        };

        const vectors = {
            S0_L1_Create: V_BASE,
            S1_L0_ReusePersistent: V_ORTHOGONAL_B,
            S1_L1_Create: V_ORTHOGONAL_C,
            S2_L0_KeepCreate: V_ORTHOGONAL_D,
            S2_L1_TempReuseOfS0L1: V_SIM_090,
            S3_L0_Create: unitVec(0, 1, 1, 0)
        };

        const result = await processLabelAnalysis(analysis, {
            embeddingModel: TEST_MODEL,
            embeddingDimensions: TEST_DIMS,
            generateEmbeddingFn: async ({ label_name }) => {
                embeddedNames.push(label_name);
                return {
                    embedding: vectors[label_name],
                    embeddingModel: TEST_MODEL,
                    embeddingDimensions: TEST_DIMS
                };
            },
            findSimilarPersistentLabelsFn: async () => [
                {
                    candidate_reference: "PERSISTENT_50",
                    candidate_source: "PERSISTENT",
                    label_id: 50,
                    label_name: "Persistent Robotics Label",
                    label_description: "Canonical robotics description.",
                    similarity: 0.91
                }
            ],
            verifyPersistentLabelFn: async () => ({ valid: true }),
            analyzeProposedLabelFn: async ({ proposed_label, candidates }) => {
                if (proposed_label.label_name === "S1_L0_ReusePersistent") {
                    return JSON.stringify({
                        decision: "REUSE",
                        matched_candidate_reference: "PERSISTENT_50",
                        matched_candidate_source: "PERSISTENT",
                        matched_label_id: 50,
                        matched_label_name: "Persistent Robotics Label",
                        matched_label_description: "Canonical robotics description.",
                        reason: "Matches persistent 50."
                    });
                }
                if (proposed_label.label_name === "S2_L1_TempReuseOfS0L1") {
                    const temp = candidates.find((c) => c.candidate_source === "TEMPORARY");
                    assert.ok(temp && temp.label_name === "S0_L1_Create");
                    return JSON.stringify({
                        decision: "REUSE",
                        matched_candidate_reference: temp.candidate_reference,
                        matched_candidate_source: "TEMPORARY",
                        matched_label_id: null,
                        matched_label_name: temp.label_name,
                        matched_label_description: temp.label_description,
                        reason: "Matches S0_L1_Create."
                    });
                }
                return JSON.stringify({
                    decision: "CREATE",
                    matched_candidate_reference: null,
                    matched_candidate_source: null,
                    matched_label_id: null,
                    matched_label_name: null,
                    matched_label_description: null,
                    reason: "New label."
                });
            }
        });

        assert.strictEqual(result.completed, true);
        // Original REUSE label in section 0, label 0 was NEVER embedded
        assert.ok(!embeddedNames.includes("Existing Canonical 1"));
        assert.strictEqual(embeddedNames.length, 6);

        // Verify exact slot updates: Section 1 Label 1 was NOT affected by Section 2 Label 1!
        assert.strictEqual(analysis.sections[0].labels[0].label_name, "Existing Canonical 1");
        assert.strictEqual(analysis.sections[0].labels[1].label_name, "S0_L1_Create");
        assert.strictEqual(analysis.sections[1].labels[0].decision, "REUSE");
        assert.strictEqual(analysis.sections[1].labels[0].label_id, 50);
        assert.strictEqual(analysis.sections[1].labels[1].label_name, "S1_L1_Create");
        assert.strictEqual(analysis.sections[2].labels[0].label_name, "S2_L0_KeepCreate");
        assert.strictEqual(analysis.sections[2].labels[1].label_name, "S0_L1_Create");
        assert.strictEqual(analysis.sections[2].labels[1].decision, "CREATE");
        assert.strictEqual(analysis.sections[3].labels[0].label_name, "S3_L0_Create");
    });

    // =========================================================================
    // TEST 8, 9, 10, 11: INVALID LABEL-ANALYSIS RESPONSES REJECTED
    // =========================================================================
    await runTest("Test 8: Rejects unsupplied persistent candidate ID", () => {
        const supplied = [
            {
                candidate_reference: "PERSISTENT_10",
                candidate_source: "PERSISTENT",
                label_id: 10,
                label_name: "Canonical 10",
                label_description: "Desc 10",
                similarity: 0.88
            }
        ];

        const res = validateLabelAnalysisResponse(
            {
                decision: "REUSE",
                matched_candidate_reference: "PERSISTENT_999",
                matched_candidate_source: "PERSISTENT",
                matched_label_id: 999,
                matched_label_name: "Hallucinated",
                matched_label_description: "Hallucinated Desc",
                reason: "Bad ID"
            },
            supplied
        );
        assert.strictEqual(res.valid, false);
    });

    await runTest("Test 9: Rejects unsupplied temporary reference and non-null matched_label_id on temporary match", () => {
        const supplied = [
            {
                candidate_reference: "TEMP_LABEL_001",
                candidate_source: "TEMPORARY",
                label_id: null,
                label_name: "Temp One",
                label_description: "Temp Desc",
                similarity: 0.85
            }
        ];

        const missingRef = validateLabelAnalysisResponse(
            {
                decision: "REUSE",
                matched_candidate_reference: "TEMP_LABEL_999",
                matched_candidate_source: "TEMPORARY",
                matched_label_id: null,
                matched_label_name: "Temp One",
                matched_label_description: "Temp Desc",
                reason: "Bad temp ref"
            },
            supplied
        );
        assert.strictEqual(missingRef.valid, false);

        const fakeDbId = validateLabelAnalysisResponse(
            {
                decision: "REUSE",
                matched_candidate_reference: "TEMP_LABEL_001",
                matched_candidate_source: "TEMPORARY",
                matched_label_id: 1,
                matched_label_name: "Temp One",
                matched_label_description: "Temp Desc",
                reason: "Illegal DB ID on temporary match"
            },
            supplied
        );
        assert.strictEqual(fakeDbId.valid, false);
    });

    await runTest("Test 10: Rejects invalid candidate metadata (tampered name or description)", () => {
        const supplied = [
            {
                candidate_reference: "PERSISTENT_10",
                candidate_source: "PERSISTENT",
                label_id: 10,
                label_name: "Canonical 10",
                label_description: "Canonical Desc 10",
                similarity: 0.90
            }
        ];

        const wrongName = validateLabelAnalysisResponse(
            {
                decision: "REUSE",
                matched_candidate_reference: "PERSISTENT_10",
                matched_candidate_source: "PERSISTENT",
                matched_label_id: 10,
                matched_label_name: "Altered Name",
                matched_label_description: "Canonical Desc 10",
                reason: "Wrong name"
            },
            supplied
        );
        assert.strictEqual(wrongName.valid, false);

        const wrongDesc = validateLabelAnalysisResponse(
            {
                decision: "REUSE",
                matched_candidate_reference: "PERSISTENT_10",
                matched_candidate_source: "PERSISTENT",
                matched_label_id: 10,
                matched_label_name: "Canonical 10",
                matched_label_description: "Altered Desc",
                reason: "Wrong desc"
            },
            supplied
        );
        assert.strictEqual(wrongDesc.valid, false);
    });

    await runTest("Test 11: Rejects CREATE response with non-null matched fields", () => {
        const res = validateLabelAnalysisResponse(
            {
                decision: "CREATE",
                matched_candidate_reference: "PERSISTENT_10",
                matched_candidate_source: null,
                matched_label_id: 10,
                matched_label_name: "Something",
                matched_label_description: null,
                reason: "Invalid CREATE"
            },
            []
        );
        assert.strictEqual(res.valid, false);
        assert.ok(res.errors.length >= 3);
    });

    // =========================================================================
    // TEST 12 & TEST 13 & TEST 14: EMBEDDING FAILURE, LABEL FAILURE, OWNERSHIP RESET & MULTI-NEWSLETTER ISOLATION
    // =========================================================================
    await runTest("Test 12 & 13: Embedding & label-analysis failures stop current newsletter, skip Layer 2/persistence, reset ONLY affected newsletter with ownership verification, and let other newsletters succeed", async () => {
        const businessValidatedIds = [];
        const persistedIds = [];
        const resetPendingCalls = [];
        const newsletterGeminiCalls = { MSG_EMBED_FAIL: 0, MSG_LABEL_FAIL: 0, MSG_HEALTHY: 0 };

        const summary = await processUnprocessedNewsletters({
            maxRetries: 3,
            delayMs: 0,
            prepareBatchFn: async () => ({
                rawLabels: [],
                availableLabels: [],
                newsletters: [
                    {
                        source_content_id: 1,
                        message_id: "MSG_EMBED_FAIL",
                        resource_id: 1,
                        newsletter_content: "A",
                        processing_token: "tok_A"
                    },
                    {
                        source_content_id: 2,
                        message_id: "MSG_LABEL_FAIL",
                        resource_id: 1,
                        newsletter_content: "B",
                        processing_token: "tok_B"
                    },
                    {
                        source_content_id: 3,
                        message_id: "MSG_HEALTHY",
                        resource_id: 1,
                        newsletter_content: "C",
                        processing_token: "tok_C"
                    }
                ]
            }),
            analyzeFn: async ({ message_id, resource_id }) => {
                newsletterGeminiCalls[message_id] += 1;
                return JSON.stringify({
                    message_id,
                    resource_id,
                    sections: [
                        {
                            field: "AI",
                            domain: "LLMs",
                            core_concept: `Concept_${message_id}`,
                            development_direction: `Direction_${message_id}`,
                            labels: [
                                {
                                    decision: "CREATE",
                                    label_id: null,
                                    label_name: `Label_${message_id}`,
                                    label_description: `Description_${message_id}`,
                                    confidence: "0.93"
                                }
                            ]
                        }
                    ]
                });
            },
            processLabelAnalysisFn: async (analysis) =>
                processLabelAnalysis(analysis, {
                    embeddingModel: TEST_MODEL,
                    embeddingDimensions: TEST_DIMS,
                    generateEmbeddingFn: async () => {
                        if (analysis.message_id === "MSG_EMBED_FAIL") {
                            throw new Error("Embedding API 503 unavailable");
                        }
                        return {
                            embedding: V_BASE,
                            embeddingModel: TEST_MODEL,
                            embeddingDimensions: TEST_DIMS
                        };
                    },
                    findSimilarPersistentLabelsFn: async () => [],
                    analyzeProposedLabelFn: async () => {
                        if (analysis.message_id === "MSG_LABEL_FAIL") {
                            throw new Error("Label-analysis Gemini timeout");
                        }
                        return JSON.stringify({
                            decision: "CREATE",
                            matched_candidate_reference: null,
                            matched_candidate_source: null,
                            matched_label_id: null,
                            matched_label_name: null,
                            matched_label_description: null,
                            reason: "Valid new label."
                        });
                    }
                }),
            validateBusinessFn: async (parsed, expected) => {
                businessValidatedIds.push(expected.message_id);
                return { valid: true, errors: [] };
            },
            persistSingleFn: async (item) => {
                persistedIds.push(item.message_id);
                return { messageId: item.message_id, isProcessed: true };
            },
            resetPendingOwnedFn: async (messageId, token) => {
                resetPendingCalls.push({ messageId, token });
                return { count: 1 };
            }
        });

        // Label-analysis failures were NEVER sent back to newsletter Gemini retries (1 call each!)
        assert.strictEqual(newsletterGeminiCalls.MSG_EMBED_FAIL, 1);
        assert.strictEqual(newsletterGeminiCalls.MSG_LABEL_FAIL, 1);
        assert.strictEqual(newsletterGeminiCalls.MSG_HEALTHY, 1);

        // Layer 2 business validation and persistence ran ONLY for MSG_HEALTHY
        assert.deepStrictEqual(businessValidatedIds, ["MSG_HEALTHY"]);
        assert.deepStrictEqual(persistedIds, ["MSG_HEALTHY"]);

        // Only affected newsletters were reset to pending with their exact ownership tokens
        assert.deepStrictEqual(resetPendingCalls, [
            { messageId: "MSG_EMBED_FAIL", token: "tok_A" },
            { messageId: "MSG_LABEL_FAIL", token: "tok_B" }
        ]);

        assert.strictEqual(summary.completedCount, 1);
        assert.strictEqual(summary.failedCount, 2);

        // Verify ownership protection against stale failure handler token
        const { db } = makeFakeTransactionalDb([]);
        const staleReset = await resetNewsletterToPendingOwned("MSG_X", "tok_stale_old", db);
        const ownedReset = await resetNewsletterToPendingOwned("MSG_X", "tok_owner_1", db);
        assert.strictEqual(staleReset.count, 0);
        assert.strictEqual(ownedReset.count, 1);
    });

    await runTest("Test 14: Multiple newsletters have completely isolated temporary catalogues and candidate references", async () => {
        const candidatesSeenByNewsletter = { NL_1: [], NL_2: [] };

        const makeAnalysis = (messageId, labelName) => ({
            message_id: messageId,
            resource_id: 1,
            sections: [
                {
                    field: "AI",
                    domain: "LLMs",
                    core_concept: labelName,
                    development_direction: `Dir ${labelName}`,
                    labels: [
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: labelName,
                            label_description: `Desc ${labelName}`,
                            confidence: "0.95"
                        }
                    ]
                }
            ]
        });

        const nl1 = makeAnalysis("NL_1", "Shared Direction A");
        const nl2 = makeAnalysis("NL_2", "Shared Direction A");

        const opts = (nlKey) => ({
            embeddingModel: TEST_MODEL,
            embeddingDimensions: TEST_DIMS,
            generateEmbeddingFn: async () => ({
                embedding: V_BASE,
                embeddingModel: TEST_MODEL,
                embeddingDimensions: TEST_DIMS
            }),
            findSimilarPersistentLabelsFn: async () => [],
            analyzeProposedLabelFn: async ({ candidates }) => {
                candidatesSeenByNewsletter[nlKey].push(candidates);
                return JSON.stringify({
                    decision: "CREATE",
                    matched_candidate_reference: null,
                    matched_candidate_source: null,
                    matched_label_id: null,
                    matched_label_name: null,
                    matched_label_description: null,
                    reason: "New."
                });
            }
        });

        const [res1, res2] = await Promise.all([
            processLabelAnalysis(nl1, opts("NL_1")),
            processLabelAnalysis(nl2, opts("NL_2"))
        ]);

        assert.strictEqual(res1.completed, true);
        assert.strictEqual(res2.completed, true);
        // Neither newsletter saw the other's temporary catalogue entry!
        assert.strictEqual(candidatesSeenByNewsletter.NL_1[0].length, 0);
        assert.strictEqual(candidatesSeenByNewsletter.NL_2[0].length, 0);
        // Both independently started at TEMP_LABEL_001
        assert.strictEqual(res1.tasks[0].outcome.temporary_id, "TEMP_LABEL_001");
        assert.strictEqual(res2.tasks[0].outcome.temporary_id, "TEMP_LABEL_001");
    });

    console.log(`\nAll ${passed} context-aware label analysis test suites passed!`);
}

main().catch((err) => {
    console.error("Test failed:", err);
    process.exit(1);
});
