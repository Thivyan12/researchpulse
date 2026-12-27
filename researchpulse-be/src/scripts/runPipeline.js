require("dotenv").config();

const prisma = require("../config/prisma");
const { processUnprocessedNewsletters } = require("../ai/pipeline/processNewsletters");

function parseCliArgs(argv) {
    const options = {};

    for (const arg of argv) {
        if (arg.startsWith("--limit=")) {
            options.limit = Number(arg.split("=")[1]);
        } else if (arg.startsWith("--max-retries=")) {
            options.maxRetries = Number(arg.split("=")[1]);
        } else if (arg.startsWith("--delay-ms=")) {
            options.delayMs = Number(arg.split("=")[1]);
        }
    }

    return options;
}

async function run() {
    try {
        const options = parseCliArgs(process.argv.slice(2));
        console.log("Starting ResearchPulse newsletter pipeline...", options);

        const summary = await processUnprocessedNewsletters(options);

        console.log("\nPipeline Summary:");
        console.log(JSON.stringify(summary, null, 2));
    } catch (error) {
        console.error("Pipeline execution failed:", error);
        process.exitCode = 1;
    } finally {
        await prisma.$disconnect();
    }
}

run();
