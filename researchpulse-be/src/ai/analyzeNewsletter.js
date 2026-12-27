const fs = require("fs");
const path = require("path");

const { ai, MODEL } = require("./config/gemini");
const researchPulseSchema = require("./config/researchpulse.schema");

const SYSTEM_PROMPT = fs.readFileSync(
    path.join(__dirname, "prompts/researchpulse.system.txt"),
    "utf-8"
);

const analyzeNewsletter = async ({
    message_id,
    resource_id,
    available_labels,
    newsletter_content,
    retry_context = null
}) => {
    if (!message_id) {
        throw new Error("message_id is required for newsletter analysis.");
    }

    if (!Number.isInteger(resource_id)) {
        throw new Error("resource_id must be an integer for newsletter analysis.");
    }

    const input = {
        message_id,
        resource_id,
        available_labels: Array.isArray(available_labels) ? available_labels : [],
        newsletter_section: newsletter_content
    };

    if (retry_context) {
        input.correction_request = {
            instruction:
                "Your previous response failed automated validation. Correct ONLY the invalid fields or label decisions listed in validation_errors while preserving all valid analytical decisions. Return the exact input message_id and integer resource_id. For REUSE decisions, copy label_id, label_name, and label_description verbatim from available_labels. For CREATE decisions, set label_id to null and ensure the proposed label does not duplicate or conflict with an existing label in available_labels. When a section contains no meaningful technological development, set field, domain, core_concept, and development_direction to null and labels to [].",
            retry_attempt: retry_context.retry_attempt,
            previous_response: retry_context.previous_response,
            validation_errors: retry_context.validation_errors
        };
    }

    const response = await ai.models.generateContent({
        model: MODEL,

        contents: JSON.stringify(input),

        config: {
            systemInstruction: SYSTEM_PROMPT,

            temperature: 0.2,

            maxOutputTokens: 8192,

            responseMimeType: "application/json",

            responseJsonSchema: researchPulseSchema
        }
    });

    return response.text;
};

module.exports = analyzeNewsletter;
