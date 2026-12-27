const express = require("express");
const { processUnprocessedNewsletters } = require("../ai/pipeline/processNewsletters");

const router = express.Router();

// POST /pipeline/process
router.post("/process", async (req, res) => {
    try {
        const { limit, messageIds, maxRetries, delayMs } = req.body || {};

        const summary = await processUnprocessedNewsletters({
            limit,
            messageIds,
            maxRetries,
            delayMs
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
