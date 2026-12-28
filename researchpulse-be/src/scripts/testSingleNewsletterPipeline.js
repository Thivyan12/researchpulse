require("dotenv").config();

const prisma = require("../config/prisma");
const { MODEL } = require("../ai/config/gemini");
const {
    processUnprocessedNewsletters
} = require("../ai/pipeline/processNewsletters");

const TARGET_MESSAGE_ID = "1a26bd2dc0120e3d";

function parseArgs(argv) {
    const options = {
        includeFailed: false,
        resetStuck: false,
        messageId: TARGET_MESSAGE_ID,
        maxRetries: 3
    };

    for (const arg of argv) {
        if (arg === "--include-failed") {
            options.includeFailed = true;
        } else if (arg === "--reset-stuck") {
            options.resetStuck = true;
        } else if (arg.startsWith("--message-id=")) {
            options.messageId = arg.split("=")[1].trim();
        } else if (arg.startsWith("--max-retries=")) {
            options.maxRetries = Number(arg.split("=")[1]);
        }
    }

    return options;
}

function divider(title) {
    console.log(`\n============================================================`);
    console.log(`  ${title}`);
    console.log(`============================================================`);
}

function prettyPrintJson(raw) {
    if (typeof raw !== "string") {
        console.log(JSON.stringify(raw, null, 2));
        return;
    }

    try {
        const parsed = JSON.parse(raw);
        console.log(JSON.stringify(parsed, null, 2));
    } catch {
        console.log(raw);
    }
}

async function inspectDatabaseSnapshot() {
    return prisma.$transaction(async (tx) => {
        const totalContents = await tx.sourceContent.count();
        const pendingCount = await tx.sourceContent.count({
            where: { isProcessed: false, status: "pending" }
        });
        const processingCount = await tx.sourceContent.count({
            where: { isProcessed: false, status: "processing" }
        });
        const completedCount = await tx.sourceContent.count({
            where: { isProcessed: true, status: "completed" }
        });
        const failedCount = await tx.sourceContent.count({
            where: { isProcessed: false, status: "failed" }
        });
        const labelCount = await tx.label.count();
        const resourceLabelCount = await tx.resourceLabel.count();

        return {
            totalContents,
            pendingCount,
            processingCount,
            completedCount,
            failedCount,
            labelCount,
            resourceLabelCount
        };
    });
}

async function inspectTargetNewsletter(messageId) {
    return prisma.$transaction(async (tx) => {
        return tx.sourceContent.findUnique({
            where: { messageId },
            select: {
                id: true,
                messageId: true,
                resourceId: true,
                isProcessed: true,
                status: true,
                createdAt: true,
                resource: {
                    select: { id: true, name: true }
                }
            }
        });
    });
}

async function resetStuckTargetNewsletter(messageId) {
    return prisma.$transaction(async (tx) => {
        return tx.sourceContent.updateMany({
            where: {
                messageId,
                isProcessed: false,
                status: "processing"
            },
            data: {
                status: "pending"
            }
        });
    });
}

async function main() {
    const cli = parseArgs(process.argv.slice(2));
    const targetMessageId = cli.messageId;

    divider("1. ENVIRONMENT & CONFIGURATION CHECK");
    console.log("Target Message ID   :", targetMessageId);
    console.log("Active Gemini Model :", MODEL);
    console.log(
        "GEMINI_API_KEY      :",
        process.env.GEMINI_API_KEY
            ? `SET (${process.env.GEMINI_API_KEY.length} chars)`
            : "MISSING!"
    );
    console.log(
        "DATABASE_URL        :",
        process.env.DATABASE_URL ? "SET" : "MISSING!"
    );
    console.log("CLI Options         :", cli);

    divider("2. PRE-RUN DATABASE SNAPSHOT");
    const before = await inspectDatabaseSnapshot();
    console.table([before]);

    let targetRecord = await inspectTargetNewsletter(targetMessageId);

    if (!targetRecord) {
        console.error(
            `\n[ERROR] Newsletter with messageId="${targetMessageId}" was not found in source_contents.`
        );
        return;
    }

    console.log("\nTarget Newsletter Before Run:");
    console.log({
        id: targetRecord.id,
        messageId: targetRecord.messageId,
        resource: targetRecord.resource,
        isProcessed: targetRecord.isProcessed,
        status: targetRecord.status,
        createdAt: targetRecord.createdAt
    });

    if (targetRecord.isProcessed) {
        console.log(
            `\nNewsletter "${targetMessageId}" is already processed (isProcessed=true, status="${targetRecord.status}"). Nothing to run.`
        );
        return;
    }

    if (targetRecord.status === "processing") {
        if (cli.resetStuck) {
            await resetStuckTargetNewsletter(targetMessageId);
            console.log(
                `\nReset target newsletter "${targetMessageId}" from status="processing" back to "pending".`
            );
            targetRecord = await inspectTargetNewsletter(targetMessageId);
        } else {
            console.warn(
                `\n[WARN] Target newsletter "${targetMessageId}" is currently stuck in status="processing" (likely from an interrupted earlier run).`
            );
            console.warn(
                `       Re-run with: node src/scripts/testSingleNewsletterPipeline.js --reset-stuck\n`
            );
            return;
        }
    }

    if (targetRecord.status === "failed" && !cli.includeFailed) {
        console.warn(
            `\n[WARN] Target newsletter "${targetMessageId}" currently has status="failed".`
        );
        console.warn(
            `       Re-run with: node src/scripts/testSingleNewsletterPipeline.js --include-failed\n`
        );
        return;
    }

    divider(`3. RUNNING FULL PIPELINE ON NEWSLETTER "${targetMessageId}" ALONE`);

    const onEvent = (event, payload) => {
        const ts = new Date().toISOString();

        switch (event) {
            case "PREPROCESSING_COMPLETE":
                console.log(`\n[${ts}] STEP 1 - PRE-PROCESSING COMPLETE`);
                console.log(
                    `  Loaded ${payload.availableLabelsCount} existing canonical label(s) from Labels table.`
                );
                console.log(
                    `  Claimed ${payload.claimedCount} newsletter(s) (status transitioned pending -> processing):`
                );
                for (const nl of payload.claimedNewsletters) {
                    console.log(
                        `    - message_id="${nl.message_id}" | resource_id=${nl.resource_id} | contentLength=${nl.contentLength} chars`
                    );
                    console.log(`      Preview: ${nl.preview}`);
                }
                break;

            case "GEMINI_REQUEST_START":
                console.log(
                    `\n[${ts}] STEP 2 - SENDING TO GEMINI (${payload.attempt})`
                );
                console.log(
                    `  message_id="${payload.message_id}" | resource_id=${payload.resource_id} | model="${MODEL}" | catalogue=${payload.availableLabelsCount} labels | content=${payload.contentLength} chars`
                );
                if (payload.isRetry && payload.previousErrors) {
                    console.log("  Sending correction errors back to Gemini:");
                    console.log(JSON.stringify(payload.previousErrors, null, 2));
                }
                break;

            case "GEMINI_RESPONSE_RECEIVED":
                console.log(
                    `\n[${ts}] STEP 3 - GEMINI RESPONSE RECEIVED (${payload.attempt}) in ${payload.durationMs}ms (${payload.responseLength} chars)`
                );
                console.log("  --- Raw / Parsed Gemini Output ---");
                prettyPrintJson(payload.rawResponse);
                console.log("  --- End Gemini Output ---");
                break;

            case "GEMINI_API_ERROR":
                console.error(
                    `\n[${ts}] [ERROR] GEMINI API FAILED (${payload.attempt}) after ${payload.durationMs}ms:`
                );
                console.error(`  ${payload.error}`);
                break;

            case "LAYER1_VALIDATION_PASSED":
                console.log(
                    `\n[${ts}] STEP 4 - LAYER 1 (STRUCTURAL VALIDATION): PASSED (${payload.sectionsCount} section(s))`
                );
                break;

            case "LAYER1_VALIDATION_FAILED":
                console.warn(
                    `\n[${ts}] STEP 4 - LAYER 1 (STRUCTURAL VALIDATION): FAILED`
                );
                console.warn(JSON.stringify(payload.errors, null, 2));
                break;

            case "LAYER2_VALIDATION_PASSED":
                console.log(
                    `\n[${ts}] STEP 5 - LAYER 2 (BUSINESS VALIDATION): PASSED`
                );
                break;

            case "LAYER2_VALIDATION_FAILED":
                console.warn(
                    `\n[${ts}] STEP 5 - LAYER 2 (BUSINESS VALIDATION): FAILED`
                );
                console.warn(JSON.stringify(payload.errors, null, 2));
                break;

            case "LAYER2_DB_ERROR":
                console.error(
                    `\n[${ts}] STEP 5 - LAYER 2 DATABASE EXCEPTION (NOT sent to Gemini retry):`
                );
                console.error(`  ${payload.error}`);
                break;

            case "RETRY_ROUND_START":
                console.log(
                    `\n[${ts}] STEP 6 - STARTING RETRY ROUND ${payload.retry}/${payload.maxRetries} for ${payload.queueLength} newsletter(s)`
                );
                break;

            case "PERSISTENCE_START":
                console.log(
                    `\n[${ts}] STEP 7 - STARTING TRANSACTIONAL DB PERSISTENCE (${payload.completedCount} completed, ${payload.failedCount} failed)`
                );
                break;

            case "PERSISTENCE_COMPLETE":
                console.log(
                    `\n[${ts}] STEP 7 - DB PERSISTENCE FINISHED (${payload.completedCount} completed, ${payload.failedCount} failed)`
                );
                break;

            default:
                console.log(`[${ts}] ${event}`, payload);
        }
    };

    const runOptions = {
        limit: 1,
        messageIds: [targetMessageId],
        includeFailed: cli.includeFailed,
        maxRetries: cli.maxRetries,
        onEvent
    };

    const summary = await processUnprocessedNewsletters(runOptions);

    divider("4. PIPELINE SUMMARY");
    console.log(JSON.stringify(summary, null, 2));

    if (summary.items.length > 0) {
        const processedMessageId = summary.items[0].message_id;

        divider("5. POST-RUN POSTGRESQL VERIFICATION");
        const dbRow = await prisma.$transaction(async (tx) => {
            return tx.sourceContent.findUnique({
                where: { messageId: processedMessageId },
                include: {
                    resource: { select: { id: true, name: true } },
                    resourceLabels: {
                        include: {
                            label: { select: { id: true, name: true, description: true } }
                        },
                        orderBy: { occurrenceCount: "desc" }
                    }
                }
            });
        });

        console.log("SourceContent DB Record:");
        console.log({
            id: dbRow.id,
            messageId: dbRow.messageId,
            resource: dbRow.resource,
            isProcessed: dbRow.isProcessed,
            status: dbRow.status
        });

        console.log(
            `\nLinked ResourceLabels (${dbRow.resourceLabels.length} row(s)):`
        );
        if (dbRow.resourceLabels.length > 0) {
            console.table(
                dbRow.resourceLabels.map((rl) => ({
                    label_id: rl.labelId,
                    label_name: rl.label.name,
                    occurrence_count: rl.occurrenceCount
                }))
            );
        } else {
            console.log("  (none)");
        }

        const after = await inspectDatabaseSnapshot();
        console.log("\nUpdated Database Snapshot:");
        console.table([after]);
    }
}

main()
    .catch((err) => {
        console.error("\nFATAL ERROR IN SINGLE-NEWSLETTER PIPELINE TEST:", err);
        process.exitCode = 1;
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
