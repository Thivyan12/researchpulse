const researchPulseSchema = {
    type: "object",

    properties: {
        message_id: {
            type: "string",
            description: "Original newsletter message ID provided in the input."
        },

        resource_id: {
            type: "integer",
            description: "Original resource ID provided in the input."
        },

        sections: {
            type: "array",
            description: "Meaningful sections identified from the newsletter.",

            items: {
                type: "object",

                properties: {
                    field: {
                        anyOf: [
                            { type: "string" },
                            { type: "null" }
                        ],
                        description: "Broad technological field. Null when no meaningful technological development exists."
                    },

                    domain: {
                        anyOf: [
                            { type: "string" },
                            { type: "null" }
                        ],
                        description: "Specific technological domain. Null when no meaningful technological development exists."
                    },

                    core_concept: {
                        anyOf: [
                            { type: "string" },
                            { type: "null" }
                        ],
                        description: "Central technology, technique, architecture or methodology."
                    },

                    development_direction: {
                        anyOf: [
                            { type: "string" },
                            { type: "null" }
                        ],
                        description: "Meaningful technological progress or direction identified in the section."
                    },

                    labels: {
                        type: "array",
                        description: "Zero, one or two canonical technology labels.",

                        maxItems: 2,

                        items: {
                            type: "object",

                            properties: {
                                decision: {
                                    type: "string",
                                    enum: ["REUSE", "CREATE"]
                                },

                                label_id: {
                                    anyOf: [
                                        { type: "integer" },
                                        { type: "null" }
                                    ],
                                    description: "Existing canonical label ID for REUSE; null for CREATE."
                                },

                                label_name: {
                                    type: "string",
                                    description: "Canonical label name for REUSE or proposed name for CREATE."
                                },

                                label_description: {
                                    type: "string",
                                    description: "Canonical description for REUSE or proposed description for CREATE."
                                },

                                confidence: {
                                    type: "string",
                                    description: "Confidence score represented as a decimal string between 0 and 1."
                                }
                            },

                            required: [
                                "decision",
                                "label_id",
                                "label_name",
                                "label_description",
                                "confidence"
                            ],

                            additionalProperties: false
                        }
                    }
                },

                required: [
                    "field",
                    "domain",
                    "core_concept",
                    "development_direction",
                    "labels"
                ],

                additionalProperties: false
            }
        }
    },

    required: [
        "message_id",
        "resource_id",
        "sections"
    ],

    additionalProperties: false
};

module.exports = researchPulseSchema;