const labelAnalysisSchema = {
    type: "object",
    properties: {
        decision: {
            type: "string",
            enum: ["REUSE", "CREATE"],
            description: "Whether the proposed label is semantically equivalent to one of the supplied canonical labels."
        },
        matched_label_id: {
            anyOf: [
                { type: "integer" },
                { type: "null" }
            ],
            description: "The selected candidate ID for REUSE. Null for CREATE."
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
        "matched_label_id",
        "matched_label_name",
        "matched_label_description",
        "reason"
    ],
    additionalProperties: false
};

module.exports = { labelAnalysisSchema };