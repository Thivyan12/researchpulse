const labelAnalysisSchema = {
    type: "object",
    properties: {
        decision: {
            type: "string",
            enum: ["REUSE", "CREATE"],
            description: "Whether the proposed label is semantically equivalent to one of the supplied candidate labels."
        },
        matched_candidate_reference: {
            anyOf: [
                { type: "string" },
                { type: "null" }
            ],
            description: "Exact candidate_reference of the selected candidate (e.g. PERSISTENT_12 or TEMP_LABEL_001) for REUSE. Null for CREATE."
        },
        matched_candidate_source: {
            anyOf: [
                { type: "string", enum: ["PERSISTENT", "TEMPORARY"] },
                { type: "null" }
            ],
            description: "Source of the selected candidate (PERSISTENT or TEMPORARY) for REUSE. Null for CREATE."
        },
        matched_label_id: {
            anyOf: [
                { type: "integer" },
                { type: "null" }
            ],
            description: "The real PostgreSQL integer label_id for a PERSISTENT REUSE match. Must be null for TEMPORARY matches and for CREATE."
        },
        matched_label_name: {
            anyOf: [
                { type: "string" },
                { type: "null" }
            ],
            description: "The exact canonical name of the selected candidate. Null for CREATE."
        },
        matched_label_description: {
            anyOf: [
                { type: "string" },
                { type: "null" }
            ],
            description: "The exact canonical description of the selected candidate. Null for CREATE."
        },
        reason: {
            type: "string",
            description: "A concise explanation supporting the decision."
        }
    },
    required: [
        "decision",
        "matched_candidate_reference",
        "matched_candidate_source",
        "matched_label_id",
        "matched_label_name",
        "matched_label_description",
        "reason"
    ],
    additionalProperties: false
};

module.exports = { labelAnalysisSchema };
