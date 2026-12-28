const assert = require("assert");

const { validateStructure } = require("../ai/validation/structuralValidator");
const {
    buildLabelLookup,
    validateReuseLabel,
    validateCreateLabel,
    validateBusinessAgainstContext
} = require("../ai/validation/businessValidator");
const {
    persistNewsletterAnalysis,
    markNewsletterFailed,
    persistBatchResults
} = require("../ai/persistence/persistNewsletterAnalysis");
const {
    NEWSLETTER_STATUS,
    processUnprocessedNewsletters
} = require("../ai/pipeline/processNewsletters");
const {
    QUEUE_STATE,
    createPipelineQueueManager
} = require("../ai/pipeline/pipelineQueueManager");

const CANONICAL_LABELS = [
    {
        id: 1,
        name: "Large Language Model Optimization",
        description:
            "Techniques for improving the computational efficiency and performance of large language models."
    },
    {
        id: 2,
        name: "AI Agent Orchestration",
        description:
            "Methods for coordinating multiple AI agents to execute tasks, delegate responsibilities, and collaborate toward shared objectives."
    },
    {
        id: 3,
        name: "Collective Robot Learning",
        description:
            "Learning approaches where multiple robots share operational experiences and improve their capabilities through centralized training and distributed model updates."
    }
];

let passed = 0;

async function runTest(name, fn) {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
}

async function main() {
    // =========================================================================
    // LAYER 1: STRUCTURAL VALIDATION TESTS
    // =========================================================================

    await runTest("Layer 1: accepts valid REUSE + CREATE response", () => {
        const payload = JSON.stringify({
            message_id: "MSG_100",
            resource_id: 2,
            sections: [
                {
                    field: "Artificial Intelligence",
                    domain: "Large Language Models",
                    core_concept: "Speculative decoding",
                    development_direction:
                        "Reducing inference latency in large language models without degrading output quality.",
                    labels: [
                        {
                            decision: "REUSE",
                            label_id: 1,
                            label_name: "Large Language Model Optimization",
                            label_description:
                                "Techniques for improving the computational efficiency and performance of large language models.",
                            confidence: "0.97"
                        }
                    ]
                }
            ]
        });

        const res = validateStructure(payload);
        assert.strictEqual(res.valid, true);
        assert.strictEqual(res.errors.length, 0);
        assert.strictEqual(res.data.message_id, "MSG_100");
    });

    await runTest("Layer 1: accepts non-tech section with all four fields null and labels []", () => {
        const res = validateStructure({
            message_id: "MSG_101",
            resource_id: 1,
            sections: [
                {
                    field: null,
                    domain: null,
                    core_concept: null,
                    development_direction: null,
                    labels: []
                }
            ]
        });

        assert.strictEqual(res.valid, true);
        assert.strictEqual(res.errors.length, 0);
    });

    await runTest("Layer 1: rejects partial null classification fields", () => {
        const res = validateStructure({
            message_id: "MSG_102",
            resource_id: 1,
            sections: [
                {
                    field: "Artificial Intelligence",
                    domain: null,
                    core_concept: null,
                    development_direction: null,
                    labels: []
                }
            ]
        });

        assert.strictEqual(res.valid, false);
        assert.ok(res.errors.some((e) => e.code === "PARTIAL_NULL_CLASSIFICATION"));
    });

    await runTest("Layer 1: rejects all-null section with non-empty labels", () => {
        const res = validateStructure({
            message_id: "MSG_103",
            resource_id: 1,
            sections: [
                {
                    field: null,
                    domain: null,
                    core_concept: null,
                    development_direction: null,
                    labels: [
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: "Some Label",
                            label_description: "Some Description",
                            confidence: "0.80"
                        }
                    ]
                }
            ]
        });

        assert.strictEqual(res.valid, false);
        assert.ok(res.errors.some((e) => e.code === "NULL_SECTION_WITH_LABELS"));
    });

    await runTest("Layer 1: rejects >2 labels, invalid confidence, unexpected keys, and malformed JSON", () => {
        const badJson = validateStructure("{not-valid-json");
        assert.strictEqual(badJson.valid, false);
        assert.strictEqual(badJson.errors[0].code, "INVALID_JSON");

        const res = validateStructure({
            message_id: "MSG_104",
            resource_id: 1,
            unexpected_root: true,
            sections: [
                {
                    field: "AI",
                    domain: "LLMs",
                    core_concept: "Quantization",
                    development_direction: "Lower bit precision inference.",
                    labels: [
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: "Label A",
                            label_description: "Desc A",
                            confidence: "1.5"
                        },
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: "Label B",
                            label_description: "Desc B",
                            confidence: "0.8"
                        },
                        {
                            decision: "CREATE",
                            label_id: null,
                            label_name: "Label C",
                            label_description: "Desc C",
                            confidence: "0.7"
                        }
                    ]
                }
            ]
        });

        assert.strictEqual(res.valid, false);
        assert.ok(res.errors.some((e) => e.code === "UNEXPECTED_FIELD"));
        assert.ok(res.errors.some((e) => e.code === "MAX_LABELS_EXCEEDED"));
        assert.ok(res.errors.some((e) => e.code === "INVALID_CONFIDENCE"));
    });

    // =========================================================================
    // LAYER 2: BUSINESS VALIDATION TESTS (REUSE vs CREATE + IDENTITY)
    // =========================================================================

    const lookup = buildLabelLookup(CANONICAL_LABELS);

    await runTest("Layer 2 (REUSE): accepts exact canonical match and rejects ID/name/description mismatches", () => {
        const ok = validateReuseLabel(
            {
                decision: "REUSE",
                label_id: 1,
                label_name: CANONICAL_LABELS[0].name,
                label_description: CANONICAL_LABELS[0].description,
                confidence: "0.95"
            },
            lookup,
            "$.sections[0].labels[0]"
        );
        assert.strictEqual(ok.length, 0);

        const missingId = validateReuseLabel(
            {
                decision: "REUSE",
                label_id: 999,
                label_name: "Nonexistent",
                label_description: "Desc",
                confidence: "0.9"
            },
            lookup,
            "$.sections[0].labels[0]"
        );
        assert.ok(missingId.some((e) => e.code === "REUSE_LABEL_NOT_FOUND"));

        const tampered = validateReuseLabel(
            {
                decision: "REUSE",
                label_id: 1,
                label_name: "Modified LLM Optimization",
                label_description: "Modified description",
                confidence: "0.9"
            },
            lookup,
            "$.sections[0].labels[0]"
        );
        assert.ok(tampered.some((e) => e.code === "REUSE_LABEL_NAME_MISMATCH"));
        assert.ok(tampered.some((e) => e.code === "REUSE_LABEL_DESCRIPTION_MISMATCH"));
    });

    await runTest("Layer 2 (CREATE): accepts non-existent names (no similarity check) and flags exact name duplicates/conflicts", () => {
        // Brand-new distinct label passes
        const fresh = validateCreateLabel(
            {
                decision: "CREATE",
                label_id: null,
                label_name: "Editable 3D Scene Generation",
                label_description:
                    "Generating modular 3D environments and physics-simulated objects via code.",
                confidence: "0.94"
            },
            lookup,
            "$.sections[0].labels[0]",
            new Map()
        );
        assert.strictEqual(fresh.length, 0);

        // Similar-sounding name that does NOT exist in Labels is accepted (no similarity check)
        const similarButNew = validateCreateLabel(
            {
                decision: "CREATE",
                label_id: null,
                label_name: "AI Agent Orchestrations",
                label_description: "Coordinating autonomous multi-agent task pipelines.",
                confidence: "0.88"
            },
            lookup,
            "$.sections[0].labels[0]",
            new Map()
        );
        assert.strictEqual(similarButNew.length, 0);

        // Exact duplicate name (case-insensitive) + matching description -> CREATE_DUPLICATE_LABEL
        const exactDup = validateCreateLabel(
            {
                decision: "CREATE",
                label_id: null,
                label_name: "large language model optimization",
                label_description:
                    "Techniques for improving the computational efficiency and performance of large language models.",
                confidence: "0.90"
            },
            lookup,
            "$.sections[0].labels[0]",
            new Map()
        );
        assert.ok(exactDup.some((e) => e.code === "CREATE_DUPLICATE_LABEL"));

        // Exact existing name + different meaning -> CREATE_SEMANTIC_CONFLICT
        const conflict = validateCreateLabel(
            {
                decision: "CREATE",
                label_id: null,
                label_name: "Collective Robot Learning",
                label_description:
                    "Mechanical joint calibration and battery thermal regulation for autonomous drones.",
                confidence: "0.85"
            },
            lookup,
            "$.sections[0].labels[0]",
            new Map()
        );
        assert.ok(conflict.some((e) => e.code === "CREATE_SEMANTIC_CONFLICT"));
    });

    await runTest("Layer 2 (Identity): rejects message_id, resource_id, and ownership mismatches", () => {
        const res = validateBusinessAgainstContext(
            {
                message_id: "WRONG_MSG",
                resource_id: 99,
                sections: []
            },
            { message_id: "MSG_200", resource_id: 2 },
            {
                sourceContent: {
                    id: 10,
                    messageId: "MSG_200",
                    resourceId: 1,
                    isProcessed: false,
                    status: "processing"
                },
                resource: { id: 2, name: "Newsletter B" },
                labels: CANONICAL_LABELS
            }
        );

        assert.strictEqual(res.valid, false);
        assert.ok(res.errors.some((e) => e.code === "MESSAGE_ID_MISMATCH"));
        assert.ok(res.errors.some((e) => e.code === "RESOURCE_ID_MISMATCH"));
        assert.ok(res.errors.some((e) => e.code === "SOURCE_RESOURCE_MISMATCH"));
    });

    // =========================================================================
    // RETRY LOOP, DB STATUS TRANSITIONS & DB OUTAGE ISOLATION TESTS
    // =========================================================================

    await runTest("Pipeline orchestrator: retry loop (max 3), status updates, and persistence gating", async () => {
        const persistedMessages = [];
        const failedMessages = [];
        const retryPayloadsSeen = [];
        const callCounts = { MSG_OK: 0, MSG_RETRY: 0, MSG_FAIL: 0 };

        const summary = await processUnprocessedNewsletters({
            maxRetries: 3,
            delayMs: 0,
            prepareBatchFn: async () => ({
                rawLabels: CANONICAL_LABELS,
                availableLabels: CANONICAL_LABELS.map((l) => ({
                    label_id: l.id,
                    label_name: l.name,
                    label_description: l.description
                })),
                newsletters: [
                    { source_content_id: 1, message_id: "MSG_OK", resource_id: 1, newsletter_content: "A" },
                    { source_content_id: 2, message_id: "MSG_RETRY", resource_id: 1, newsletter_content: "B" },
                    { source_content_id: 3, message_id: "MSG_FAIL", resource_id: 1, newsletter_content: "C" }
                ]
            }),
            fetchCatalogueFn: async () => ({
                rawLabels: CANONICAL_LABELS,
                availableLabels: CANONICAL_LABELS.map((l) => ({
                    label_id: l.id,
                    label_name: l.name,
                    label_description: l.description
                }))
            }),
            analyzeFn: async ({ message_id, resource_id, retry_context }) => {
                callCounts[message_id] += 1;
                if (retry_context) {
                    retryPayloadsSeen.push({ message_id, retry_context });
                }

                if (message_id === "MSG_OK") {
                    return JSON.stringify({
                        message_id,
                        resource_id,
                        sections: [
                            {
                                field: null,
                                domain: null,
                                core_concept: null,
                                development_direction: null,
                                labels: []
                            }
                        ]
                    });
                }

                if (message_id === "MSG_RETRY") {
                    if (callCounts[message_id] < 3) {
                        return JSON.stringify({
                            message_id,
                            resource_id,
                            sections: [
                                {
                                    field: "AI",
                                    domain: null,
                                    core_concept: null,
                                    development_direction: null,
                                    labels: []
                                }
                            ]
                        });
                    }

                    return JSON.stringify({
                        message_id,
                        resource_id,
                        sections: [
                            {
                                field: "Artificial Intelligence",
                                domain: "Large Language Models",
                                core_concept: "KV cache compression",
                                development_direction: "Reducing inference memory usage.",
                                labels: [
                                    {
                                        decision: "REUSE",
                                        label_id: 1,
                                        label_name: CANONICAL_LABELS[0].name,
                                        label_description: CANONICAL_LABELS[0].description,
                                        confidence: "0.96"
                                    }
                                ]
                            }
                        ]
                    });
                }

                return "not valid json";
            },
            validateBusinessFn: async (parsed, expected) =>
                validateBusinessAgainstContext(parsed, expected, {
                    sourceContent: {
                        id: 1,
                        messageId: expected.message_id,
                        resourceId: expected.resource_id,
                        isProcessed: false,
                        status: "processing"
                    },
                    resource: { id: 1, name: "Test Resource" },
                    labels: CANONICAL_LABELS
                }),
            persistSingleFn: async (item) => {
                persistedMessages.push(item.message_id);
                return { messageId: item.message_id, isProcessed: true, status: "completed" };
            },
            markFailedFn: async (messageId) => {
                failedMessages.push(messageId);
                return { messageId, status: "failed", isProcessed: false };
            }
        });

        assert.strictEqual(summary.total, 3);
        assert.strictEqual(summary.completedCount, 2);
        assert.strictEqual(summary.failedCount, 1);

        const okItem = summary.items.find((i) => i.message_id === "MSG_OK");
        const retryItem = summary.items.find((i) => i.message_id === "MSG_RETRY");
        const failItem = summary.items.find((i) => i.message_id === "MSG_FAIL");

        assert.strictEqual(okItem.status, NEWSLETTER_STATUS.COMPLETED);
        assert.strictEqual(okItem.attempts, 1);
        assert.strictEqual(okItem.retryCount, 0);

        assert.strictEqual(retryItem.status, NEWSLETTER_STATUS.COMPLETED);
        assert.strictEqual(retryItem.attempts, 3);
        assert.strictEqual(retryItem.retryCount, 2);

        assert.strictEqual(failItem.status, NEWSLETTER_STATUS.FAILED);
        assert.strictEqual(failItem.attempts, 4); // 1 initial + 3 retries
        assert.strictEqual(failItem.retryCount, 3);
        assert.strictEqual(failItem.lastResponse, "not valid json");

        assert.deepStrictEqual(persistedMessages.sort(), ["MSG_OK", "MSG_RETRY"]);
        assert.deepStrictEqual(failedMessages, ["MSG_FAIL"]);

        const msgRetryAttempt1 = retryPayloadsSeen.find(
            (r) => r.message_id === "MSG_RETRY" && r.retry_context.retry_attempt === 1
        );
        assert.ok(msgRetryAttempt1);
        assert.ok(
            msgRetryAttempt1.retry_context.validation_errors.some(
                (e) => e.code === "PARTIAL_NULL_CLASSIFICATION"
            )
        );
    });

    await runTest("Pipeline orchestrator: isolates validateBusinessFn DB exceptions without sending DB errors to Gemini", async () => {
        const geminiCalls = { MSG_DB_OUTAGE: 0, MSG_HEALTHY: 0 };
        const persistedMessages = [];
        const failedMessages = [];

        const summary = await processUnprocessedNewsletters({
            maxRetries: 3,
            delayMs: 0,
            prepareBatchFn: async () => ({
                rawLabels: CANONICAL_LABELS,
                availableLabels: CANONICAL_LABELS.map((l) => ({
                    label_id: l.id,
                    label_name: l.name,
                    label_description: l.description
                })),
                newsletters: [
                    { source_content_id: 1, message_id: "MSG_DB_OUTAGE", resource_id: 1, newsletter_content: "A" },
                    { source_content_id: 2, message_id: "MSG_HEALTHY", resource_id: 1, newsletter_content: "B" }
                ]
            }),
            analyzeFn: async ({ message_id, resource_id }) => {
                geminiCalls[message_id] += 1;
                return JSON.stringify({
                    message_id,
                    resource_id,
                    sections: [
                        {
                            field: null,
                            domain: null,
                            core_concept: null,
                            development_direction: null,
                            labels: []
                        }
                    ]
                });
            },
            validateBusinessFn: async (parsed, expected) => {
                if (expected.message_id === "MSG_DB_OUTAGE") {
                    throw new Error("P1001: Can't reach database server at localhost:5432");
                }
                return { valid: true, errors: [] };
            },
            persistSingleFn: async (item) => {
                persistedMessages.push(item.message_id);
                return { messageId: item.message_id, isProcessed: true, status: "completed" };
            },
            markFailedFn: async (messageId) => {
                failedMessages.push(messageId);
                return { messageId, status: "failed", isProcessed: false };
            }
        });

        // Pipeline did NOT crash and healthy newsletter still completed
        assert.strictEqual(summary.total, 2);
        assert.strictEqual(summary.completedCount, 1);
        assert.strictEqual(summary.failedCount, 1);

        // DB outage item was NEVER retried with Gemini (only 1 call, 0 retries)
        const outageItem = summary.items.find((i) => i.message_id === "MSG_DB_OUTAGE");
        assert.strictEqual(geminiCalls.MSG_DB_OUTAGE, 1);
        assert.strictEqual(outageItem.status, NEWSLETTER_STATUS.FAILED);
        assert.strictEqual(outageItem.retryCount, 0);
        assert.strictEqual(outageItem.errors[0].layer, "DATABASE");
        assert.strictEqual(outageItem.errors[0].code, "BUSINESS_VALIDATION_DB_ERROR");

        assert.deepStrictEqual(persistedMessages, ["MSG_HEALTHY"]);
        assert.deepStrictEqual(failedMessages, ["MSG_DB_OUTAGE"]);
    });

    // =========================================================================
    // TRANSACTIONAL PERSISTENCE & DB STATUS TESTS
    // =========================================================================

    await runTest("Persistence: aggregates occurrenceCount, sets isProcessed=true & status=completed inside transaction", async () => {
        const upsertedResourceLabels = [];
        let createdLabelIdCounter = 100;
        let updatedSourceFields = null;
        let transactionUsed = false;

        const fakeDb = {
            $transaction: async (callback) => {
                transactionUsed = true;
                const fakeTx = {
                    sourceContent: {
                        findUnique: async () => ({
                            id: 1,
                            messageId: "MSG_PERSIST",
                            resourceId: 2,
                            isProcessed: false,
                            status: "processing"
                        }),
                        update: async ({ data }) => {
                            updatedSourceFields = data;
                            return { messageId: "MSG_PERSIST", ...data };
                        }
                    },
                    label: {
                        findUnique: async ({ where }) =>
                            CANONICAL_LABELS.find((l) => l.id === where.id) || null,
                        findFirst: async () => null,
                        upsert: async ({ create }) => ({
                            id: ++createdLabelIdCounter,
                            name: create.name,
                            description: create.description
                        })
                    },
                    resourceLabel: {
                        upsert: async ({ create }) => {
                            upsertedResourceLabels.push(create);
                            return create;
                        }
                    }
                };
                return callback(fakeTx);
            }
        };

        const trackedItem = {
            message_id: "MSG_PERSIST",
            resource_id: 2,
            status: NEWSLETTER_STATUS.COMPLETED,
            validatedOutput: {
                message_id: "MSG_PERSIST",
                resource_id: 2,
                sections: [
                    {
                        field: "AI",
                        domain: "LLMs",
                        core_concept: "Pruning",
                        development_direction: "Faster inference.",
                        labels: [
                            {
                                decision: "REUSE",
                                label_id: 1,
                                label_name: CANONICAL_LABELS[0].name,
                                label_description: CANONICAL_LABELS[0].description,
                                confidence: "0.95"
                            }
                        ]
                    },
                    {
                        field: "AI",
                        domain: "LLMs",
                        core_concept: "Quantization",
                        development_direction: "Lower precision inference.",
                        labels: [
                            {
                                decision: "REUSE",
                                label_id: 1,
                                label_name: CANONICAL_LABELS[0].name,
                                label_description: CANONICAL_LABELS[0].description,
                                confidence: "0.93"
                            },
                            {
                                decision: "CREATE",
                                label_id: null,
                                label_name: "Editable 3D Scene Generation",
                                label_description: "Code-driven editable 3D scene creation.",
                                confidence: "0.91"
                            }
                        ]
                    },
                    {
                        field: "AI",
                        domain: "3D AI",
                        core_concept: "Procedural 3D assets",
                        development_direction: "Iterative editable 3D generation.",
                        labels: [
                            {
                                decision: "CREATE",
                                label_id: null,
                                label_name: "Editable 3D Scene Generation",
                                label_description: "Code-driven editable 3D scene creation.",
                                confidence: "0.90"
                            }
                        ]
                    }
                ]
            }
        };

        const result = await persistNewsletterAnalysis(trackedItem, fakeDb);

        assert.strictEqual(transactionUsed, true);
        assert.deepStrictEqual(updatedSourceFields, {
            isProcessed: true,
            status: NEWSLETTER_STATUS.COMPLETED
        });
        assert.strictEqual(result.createdLabels.length, 1);
        assert.strictEqual(result.createdLabels[0].id, 101);

        const reusedCount = upsertedResourceLabels.find((r) => r.labelId === 1);
        const createdCount = upsertedResourceLabels.find((r) => r.labelId === 101);

        assert.strictEqual(reusedCount.occurrenceCount, 2);
        assert.strictEqual(createdCount.occurrenceCount, 2);
    });

    await runTest("Persistence: marks failed items with status=failed in DB transaction while keeping isProcessed=false", async () => {
        const failedIds = [];
        let markFailedUpdatePayload = null;

        const fakeFailDb = {
            $transaction: async (callback) => {
                const fakeTx = {
                    sourceContent: {
                        update: async ({ where, data }) => {
                            markFailedUpdatePayload = { where, data };
                            return { messageId: where.messageId, status: data.status, isProcessed: false };
                        }
                    }
                };
                return callback(fakeTx);
            }
        };

        await markNewsletterFailed("MSG_DIRECT_FAIL", fakeFailDb);
        assert.deepStrictEqual(markFailedUpdatePayload, {
            where: { messageId: "MSG_DIRECT_FAIL" },
            data: { status: NEWSLETTER_STATUS.FAILED }
        });

        const failedItem = {
            message_id: "MSG_SHOULD_FAIL",
            status: NEWSLETTER_STATUS.FAILED,
            errors: [{ layer: "STRUCTURAL", code: "INVALID_JSON", message: "bad" }],
            validatedOutput: null
        };

        const dbErrorItem = {
            message_id: "MSG_DB_ERR",
            status: NEWSLETTER_STATUS.COMPLETED,
            errors: [],
            validatedOutput: { message_id: "MSG_DB_ERR", resource_id: 1, sections: [] }
        };

        await persistBatchResults([failedItem, dbErrorItem], {
            persistSingle: async () => {
                throw new Error("Simulated transaction rollback");
            },
            markFailed: async (messageId) => {
                failedIds.push(messageId);
            }
        });

        assert.strictEqual(failedItem.status, NEWSLETTER_STATUS.FAILED);
        assert.strictEqual(dbErrorItem.status, NEWSLETTER_STATUS.FAILED);
        assert.ok(dbErrorItem.errors.some((e) => e.code === "DB_PERSISTENCE_ERROR"));
        assert.deepStrictEqual(failedIds, ["MSG_SHOULD_FAIL", "MSG_DB_ERR"]);
    });

    // =========================================================================
    // UNIFIED QUEUE MANAGER TESTS (DYNAMIC QUEUE, ETA, ISOLATION, GRACEFUL STOP)
    // =========================================================================

    await runTest("Queue manager: dynamic mid-run enqueuing, rolling-average ETA, and live percentage", async () => {
        const order = [];
        let releaseFirst;
        const firstStarted = new Promise((resolve) => {
            releaseFirst = resolve;
        });
        let continueFirst;
        const firstGate = new Promise((resolve) => {
            continueFirst = resolve;
        });

        const records = [
            { sourceContentId: 1, messageId: "MSG_Q1", resourceId: 1, resourceName: "Source A" },
            { sourceContentId: 2, messageId: "MSG_Q2", resourceId: 1, resourceName: "Source A" }
        ];

        const queue = createPipelineQueueManager({
            fetchEligibleFn: async ({ messageIds }) =>
                records.filter((r) => !messageIds || messageIds.includes(r.messageId)),
            processOneFn: async ({ messageIds }) => {
                const id = messageIds[0];
                order.push(id);

                if (id === "MSG_Q1") {
                    releaseFirst();
                    await firstGate;
                    await new Promise((r) => setTimeout(r, 30));
                } else {
                    await new Promise((r) => setTimeout(r, 20));
                }

                return {
                    total: 1,
                    completedCount: 1,
                    failedCount: 0,
                    items: [{ message_id: id, attempts: 1, retryCount: 0, persistenceResult: { createdLabels: [], resourceLabels: [] } }]
                };
            }
        });

        // Start Newsletter 1
        const startRes = await queue.enqueueNewsletters({ messageIds: ["MSG_Q1"] });
        assert.strictEqual(startRes.started, true);
        assert.strictEqual(startRes.enqueuedCount, 1);

        await firstStarted;

        // While MSG_Q1 is actively processing, enqueue MSG_Q2
        const midSnapBefore = queue.getStatusSnapshot();
        assert.strictEqual(midSnapBefore.avgDurationMs, null);
        assert.strictEqual(midSnapBefore.estimatedRemainingMs, null);

        const secondRes = await queue.enqueueNewsletters({ messageIds: ["MSG_Q2"] });
        assert.strictEqual(secondRes.alreadyRunning, true);
        assert.strictEqual(secondRes.enqueuedCount, 1);
        assert.strictEqual(secondRes.snapshot.totalEnqueued, 2);
        assert.strictEqual(secondRes.snapshot.statusByMessageId.MSG_Q1.state, "processing");
        assert.strictEqual(secondRes.snapshot.statusByMessageId.MSG_Q2.state, "queued");
        assert.strictEqual(secondRes.snapshot.statusByMessageId.MSG_Q2.position, 1);

        // Release MSG_Q1 and let queue finish
        continueFirst();
        const finalSnap = await queue.waitForIdle();

        assert.deepStrictEqual(order, ["MSG_Q1", "MSG_Q2"]);
        assert.strictEqual(finalSnap.state, QUEUE_STATE.COMPLETED);
        assert.strictEqual(finalSnap.completedCount, 2);
        assert.strictEqual(finalSnap.failedCount, 0);
        assert.strictEqual(finalSnap.percentComplete, 100);
        assert.ok(finalSnap.avgDurationMs >= 15);
        assert.strictEqual(finalSnap.estimatedRemainingMs, 0);
    });

    await runTest("Queue manager: isolates unexpected errors on one newsletter without affecting others", async () => {
        const markedFailed = [];
        const records = [
            { sourceContentId: 1, messageId: "MSG_E1", resourceId: 1, resourceName: "Source A" },
            { sourceContentId: 2, messageId: "MSG_E2", resourceId: 1, resourceName: "Source A" },
            { sourceContentId: 3, messageId: "MSG_E3", resourceId: 1, resourceName: "Source A" }
        ];

        const queue = createPipelineQueueManager({
            fetchEligibleFn: async () => records,
            processOneFn: async ({ messageIds }) => {
                const id = messageIds[0];
                if (id === "MSG_E2") {
                    throw new Error("Simulated unexpected Gemini SDK crash");
                }
                return {
                    total: 1,
                    completedCount: 1,
                    failedCount: 0,
                    items: [{ message_id: id, attempts: 1, retryCount: 0, persistenceResult: { createdLabels: [], resourceLabels: [] } }]
                };
            },
            markFailedFn: async (messageId) => {
                markedFailed.push(messageId);
            }
        });

        await queue.enqueueNewsletters({});
        const finalSnap = await queue.waitForIdle();

        assert.strictEqual(finalSnap.state, QUEUE_STATE.COMPLETED);
        assert.strictEqual(finalSnap.completedCount, 2);
        assert.strictEqual(finalSnap.failedCount, 1);
        assert.strictEqual(finalSnap.percentComplete, 100);
        assert.deepStrictEqual(markedFailed, ["MSG_E2"]);
    });

    await runTest("Queue manager: graceful stop finishes active newsletter and resets unstarted items to pending", async () => {
        const processed = [];
        const resetToPendingCalls = [];

        let notifyFirstRunning;
        const firstRunning = new Promise((resolve) => {
            notifyFirstRunning = resolve;
        });
        let finishFirst;
        const firstBlocker = new Promise((resolve) => {
            finishFirst = resolve;
        });

        const records = [
            { sourceContentId: 1, messageId: "MSG_S1", resourceId: 1, resourceName: "Source A" },
            { sourceContentId: 2, messageId: "MSG_S2", resourceId: 1, resourceName: "Source A" },
            { sourceContentId: 3, messageId: "MSG_S3", resourceId: 1, resourceName: "Source A" }
        ];

        const queue = createPipelineQueueManager({
            fetchEligibleFn: async () => records,
            processOneFn: async ({ messageIds }) => {
                const id = messageIds[0];
                processed.push(id);
                if (id === "MSG_S1") {
                    notifyFirstRunning();
                    await firstBlocker;
                }
                return {
                    total: 1,
                    completedCount: 1,
                    failedCount: 0,
                    items: [{ message_id: id, attempts: 1, retryCount: 0, persistenceResult: { createdLabels: [], resourceLabels: [] } }]
                };
            },
            resetToPendingFn: async (ids) => {
                resetToPendingCalls.push(ids);
                return { count: ids.length };
            }
        });

        await queue.enqueueNewsletters({});
        await firstRunning;

        // Request graceful stop while MSG_S1 is actively processing
        const stopRes = queue.requestStop();
        assert.strictEqual(stopRes.stopping, true);
        assert.strictEqual(stopRes.snapshot.state, QUEUE_STATE.STOPPING);

        // Allow MSG_S1 to finish cleanly
        finishFirst();
        const stoppedSnap = await queue.waitForIdle();

        assert.strictEqual(stoppedSnap.state, QUEUE_STATE.STOPPED);
        assert.deepStrictEqual(processed, ["MSG_S1"]);
        assert.strictEqual(stoppedSnap.completedCount, 1);
        assert.strictEqual(stoppedSnap.cancelledCount, 2);
        assert.deepStrictEqual(resetToPendingCalls, [["MSG_S2", "MSG_S3"]]);
    });

    console.log(`\nAll ${passed} tests passed!`);
}

main().catch((err) => {
    console.error("Test failed:", err);
    process.exit(1);
});
