const express = require("express");
const { processUnprocessedNewsletters } = require("../ai/pipeline/processNewsletters");
const { pipelineQueueManager } = require("../ai/pipeline/pipelineQueueManager");

const router = express.Router();

// POST /pipeline/start (enqueue batch or single newsletter into the async FIFO queue)
router.post("/start", async (req, res) => {
    try {
        const {
            limit,
            messageIds,
            resourceId,
            includeFailed = true,
            maxRetries,
            delayMs
        } = req.body || {};

        const result = await pipelineQueueManager.enqueueNewsletters({
            limit,
            messageIds,
            resourceId,
            includeFailed,
            maxRetries,
            delayMs
        });

        res.status(200).json({
            success: true,
            ...result
        });
    } catch (error) {
        const statusCode = error.statusCode || 500;
        console.error("Pipeline start error:", error);

        res.status(statusCode).json({
            success: false,
            message: error.message || "Failed to enqueue newsletters for processing",
            error: error.message
        });
    }
});

// GET /pipeline/status (live progress %, rolling-average ETA, active item, queue, results)
router.get("/status", (req, res) => {
    try {
        const snapshot = pipelineQueueManager.getStatusSnapshot();
        res.status(200).json({
            success: true,
            ...snapshot
        });
    } catch (error) {
        console.error("Pipeline status error:", error);
        res.status(500).json({
            success: false,
            message: "Failed to retrieve pipeline status",
            error: error.message
        });
    }
});

// POST /pipeline/stop (gracefully stop after current newsletter finishes; return unstarted to pending)
router.post("/stop", (req, res) => {
    try {
        const result = pipelineQueueManager.requestStop();
        res.status(200).json({
            success: true,
            ...result
        });
    } catch (error) {
        console.error("Pipeline stop error:", error);
        res.status(500).json({
            success: false,
            message: "Failed to stop pipeline",
            error: error.message
        });
    }
});

// POST /pipeline/reset-stuck (reset any rows left in status="processing" from an interrupted run)
router.post("/reset-stuck", async (req, res) => {
    try {
        const result = await pipelineQueueManager.resetStuckProcessing();
        res.status(200).json({
            success: true,
            ...result
        });
    } catch (error) {
        const statusCode = error.statusCode || 500;
        console.error("Pipeline reset-stuck error:", error);
        res.status(statusCode).json({
            success: false,
            message: error.message || "Failed to reset stuck newsletters",
            error: error.message
        });
    }
});

// POST /pipeline/process (legacy synchronous endpoint preserved for direct API scripts)
router.post("/process", async (req, res) => {
    try {
        const { limit, messageIds, includeFailed, maxRetries, delayMs } = req.body || {};

        const summary = await processUnprocessedNewsletters({
            limit,
            messageIds,
            includeFailed: Boolean(includeFailed),
            maxRetries,
            delayMs,
            verbose: true
        });

        res.status(200).json({
            success: true,
            ...summary
        });
    } catch (error) {
        console.error("Pipeline processing error:", error);

        res.status(500).json({
            success: false,
            message: "Failed to process newsletters",
            error: error.message
        });
    }
});

module.exports = router;
