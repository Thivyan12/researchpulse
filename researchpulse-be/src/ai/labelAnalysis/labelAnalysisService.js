const fs = require("fs");
const path = require("path");

const { labelAnalysisAi, LABEL_ANALYSIS_MODEL } = require("../config/gemini");
const { labelAnalysisSchema } = require("../config/labelAnalysisSchema");

const LABEL_ANALYSIS_SYSTEM_PROMPT = fs.readFileSync(
    path.join(__dirname, "../prompts/labelAnalysis.system.txt"),
    "utf-8"
);

const REQUIRED_KEYS = [
    "decision",
    "matched_candidate_reference",
    "matched_candidate_source",
    "matched_label_id",
    "matched_label_name",
    "matched_label_description",
    "reason"
];
const REQUIRED_KEY_SET = new Set(REQUIRED_KEYS);

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Send one proposed CREATE label and its combined candidate list
 * (persistent + temporary) to the dedicated Gemini label-analysis model.
 */
async function analyzeProposedLabel(
    { proposed_label, development_direction, candidates },
    options = {}
) {
    const client = options.client || labelAnalysisAi;
    const model = (options.model || LABEL_ANALYSIS_MODEL).trim();

    if (!options.client && !process.env.GEMINI_LABEL_KEY) {
        throw new Error(
            "GEMINI_LABEL_KEY environment variable is not configured."
        );
    }

    const payload = {
        proposed_label: {
            label_name: proposed_label.label_name,
            label_description: proposed_label.label_description
        },
        development_direction,
        candidates: Array.isArray(candidates) ? candidates : []
    };

    const response = await client.models.generateContent({
        model,
        contents: JSON.stringify(payload),
        config: {
            systemInstruction: LABEL_ANALYSIS_SYSTEM_PROMPT,
            temperature: 0.1,
            maxOutputTokens: 2048,
            responseMimeType: "application/json",
            responseJsonSchema: labelAnalysisSchema
        }
    });

    return response.text;
}

/**
 * Independently validate the Gemini label-analysis structured JSON response
 * against the exact candidate set supplied in that request.
 */
function validateLabelAnalysisResponse(rawResponse, suppliedCandidates = []) {
    const errors = [];
    let parsed = rawResponse;

    if (typeof rawResponse === "string") {
        const trimmed = rawResponse.trim();
        if (!trimmed) {
            return {
                valid: false,
                data: null,
                errors: ["Label analysis Gemini returned an empty response."]
            };
        }

        try {
            parsed = JSON.parse(trimmed);
        } catch (err) {
            return {
                valid: false,
                data: null,
                errors: [`Label analysis response is not valid JSON: ${err.message}`]
            };
        }
    }

    if (!isPlainObject(parsed)) {
        return {
            valid: false,
            data: null,
            errors: ["Label analysis response must be a JSON object."]
        };
    }

    for (const key of REQUIRED_KEYS) {
        if (!Object.prototype.hasOwnProperty.call(parsed, key)) {
            errors.push(`Missing required field "${key}".`);
        }
    }

    for (const key of Object.keys(parsed)) {
        if (!REQUIRED_KEY_SET.has(key)) {
            errors.push(`Unexpected field "${key}" in label analysis response.`);
        }
    }

    if (parsed.decision !== "REUSE" && parsed.decision !== "CREATE") {
        errors.push('decision must be either "REUSE" or "CREATE".');
    }

    if (typeof parsed.reason !== "string" || !parsed.reason.trim()) {
        errors.push("reason must be a non-empty string.");
    }

    if (errors.length > 0) {
        return { valid: false, data: null, errors };
    }

    if (parsed.decision === "CREATE") {
        if (parsed.matched_candidate_reference !== null) {
            errors.push("CREATE decision must have matched_candidate_reference set to null.");
        }
        if (parsed.matched_candidate_source !== null) {
            errors.push("CREATE decision must have matched_candidate_source set to null.");
        }
        if (parsed.matched_label_id !== null) {
            errors.push("CREATE decision must have matched_label_id set to null.");
        }
        if (parsed.matched_label_name !== null) {
            errors.push("CREATE decision must have matched_label_name set to null.");
        }
        if (parsed.matched_label_description !== null) {
            errors.push("CREATE decision must have matched_label_description set to null.");
        }

        return {
            valid: errors.length === 0,
            data: errors.length === 0 ? parsed : null,
            errors
        };
    }

    // REUSE validation against the exact supplied candidate set
    if (
        typeof parsed.matched_candidate_reference !== "string" ||
        !parsed.matched_candidate_reference.trim()
    ) {
        errors.push("REUSE decision requires a non-empty matched_candidate_reference.");
    }

    if (
        parsed.matched_candidate_source !== "PERSISTENT" &&
        parsed.matched_candidate_source !== "TEMPORARY"
    ) {
        errors.push(
            'REUSE decision requires matched_candidate_source to be "PERSISTENT" or "TEMPORARY".'
        );
    }

    if (errors.length > 0) {
        return { valid: false, data: null, errors };
    }

    const candidate = suppliedCandidates.find(
        (c) =>
            c.candidate_reference === parsed.matched_candidate_reference &&
            c.candidate_source === parsed.matched_candidate_source
    );

    if (!candidate) {
        errors.push(
            `Selected candidate "${parsed.matched_candidate_reference}" (${parsed.matched_candidate_source}) was not present in the supplied candidates.`
        );
        return { valid: false, data: null, errors };
    }

    if (parsed.matched_candidate_source === "PERSISTENT") {
        if (!Number.isInteger(parsed.matched_label_id) || parsed.matched_label_id <= 0) {
            errors.push(
                "PERSISTENT REUSE decision requires a valid positive integer matched_label_id."
            );
        } else if (parsed.matched_label_id !== candidate.label_id) {
            errors.push(
                `PERSISTENT matched_label_id (${parsed.matched_label_id}) does not match supplied candidate label_id (${candidate.label_id}).`
            );
        }
    } else if (parsed.matched_candidate_source === "TEMPORARY") {
        if (parsed.matched_label_id !== null) {
            errors.push(
                "TEMPORARY REUSE decision must set matched_label_id to null (temporary labels do not have a PostgreSQL ID)."
            );
        }
    }

    if (parsed.matched_label_name !== candidate.label_name) {
        errors.push(
            `matched_label_name "${parsed.matched_label_name}" does not exactly match candidate name "${candidate.label_name}".`
        );
    }

    if (parsed.matched_label_description !== candidate.label_description) {
        errors.push(
            "matched_label_description does not exactly match candidate description."
        );
    }

    return {
        valid: errors.length === 0,
        data: errors.length === 0 ? parsed : null,
        errors
    };
}

module.exports = {
    analyzeProposedLabel,
    validateLabelAnalysisResponse
};
