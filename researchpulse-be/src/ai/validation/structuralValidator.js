const TOP_LEVEL_KEYS = ["message_id", "resource_id", "sections"];
const SECTION_KEYS = [
    "field",
    "domain",
    "core_concept",
    "development_direction",
    "labels"
];
const CLASSIFICATION_KEYS = [
    "field",
    "domain",
    "core_concept",
    "development_direction"
];
const LABEL_KEYS = [
    "decision",
    "label_id",
    "label_name",
    "label_description",
    "confidence"
];
const ALLOWED_DECISIONS = new Set(["REUSE", "CREATE"]);
const CONFIDENCE_PATTERN = /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/;

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value) {
    return typeof value === "string" && value.trim().length > 0;
}

function createStructuralError(path, code, message) {
    return {
        layer: "STRUCTURAL",
        path,
        code,
        message
    };
}

function validateAllowedKeys(obj, expectedKeys, path, errors) {
    const expectedSet = new Set(expectedKeys);
    const actualKeys = Object.keys(obj);

    for (const key of expectedKeys) {
        if (!Object.prototype.hasOwnProperty.call(obj, key)) {
            errors.push(
                createStructuralError(
                    `${path}.${key}`,
                    "MISSING_REQUIRED_FIELD",
                    `Missing required field "${key}".`
                )
            );
        }
    }

    for (const key of actualKeys) {
        if (!expectedSet.has(key)) {
            errors.push(
                createStructuralError(
                    `${path}.${key}`,
                    "UNEXPECTED_FIELD",
                    `Unexpected field "${key}" is not allowed.`
                )
            );
        }
    }
}

/**
 * Layer 1: Structural Validation
 *
 * Validates raw Gemini output (JSON string or parsed object) against the
 * strict ResearchPulse response contract, including:
 * - JSON syntax & object shape
 * - Required fields & no unexpected properties
 * - Data types for all fields
 * - Non-tech section rule: field, domain, core_concept, development_direction
 *   must either all be non-empty strings OR all be null with labels: []
 * - Max 2 labels per section and no duplicate labels within a section
 * - Valid decision ("REUSE" | "CREATE"), label_id type, confidence in [0, 1]
 */
function validateStructure(rawResponse) {
    const errors = [];
    let parsed = rawResponse;

    if (typeof rawResponse === "string") {
        const trimmed = rawResponse.trim();

        if (!trimmed) {
            return {
                valid: false,
                data: null,
                errors: [
                    createStructuralError(
                        "$",
                        "EMPTY_RESPONSE",
                        "Gemini returned an empty response."
                    )
                ]
            };
        }

        try {
            parsed = JSON.parse(trimmed);
        } catch (err) {
            return {
                valid: false,
                data: null,
                errors: [
                    createStructuralError(
                        "$",
                        "INVALID_JSON",
                        `Response is not valid JSON: ${err.message}`
                    )
                ]
            };
        }
    }

    if (!isPlainObject(parsed)) {
        return {
            valid: false,
            data: null,
            errors: [
                createStructuralError(
                    "$",
                    "INVALID_ROOT_TYPE",
                    "Top-level response must be a JSON object."
                )
            ]
        };
    }

    validateAllowedKeys(parsed, TOP_LEVEL_KEYS, "$", errors);

    if (!isNonEmptyString(parsed.message_id)) {
        errors.push(
            createStructuralError(
                "$.message_id",
                "INVALID_MESSAGE_ID",
                "message_id must be a non-empty string."
            )
        );
    }

    if (!Number.isInteger(parsed.resource_id) || parsed.resource_id <= 0) {
        errors.push(
            createStructuralError(
                "$.resource_id",
                "INVALID_RESOURCE_ID",
                "resource_id must be a positive integer."
            )
        );
    }

    if (!Array.isArray(parsed.sections)) {
        errors.push(
            createStructuralError(
                "$.sections",
                "INVALID_SECTIONS_TYPE",
                "sections must be an array."
            )
        );

        return {
            valid: false,
            data: null,
            errors
        };
    }

    parsed.sections.forEach((section, sectionIndex) => {
        const sectionPath = `$.sections[${sectionIndex}]`;

        if (!isPlainObject(section)) {
            errors.push(
                createStructuralError(
                    sectionPath,
                    "INVALID_SECTION_TYPE",
                    "Each section must be an object."
                )
            );
            return;
        }

        validateAllowedKeys(section, SECTION_KEYS, sectionPath, errors);

        let nullCount = 0;
        let hasInvalidClassificationType = false;

        for (const fieldKey of CLASSIFICATION_KEYS) {
            const value = section[fieldKey];

            if (value === null) {
                nullCount++;
            } else if (!isNonEmptyString(value)) {
                hasInvalidClassificationType = true;
                errors.push(
                    createStructuralError(
                        `${sectionPath}.${fieldKey}`,
                        "INVALID_CLASSIFICATION_FIELD",
                        `${fieldKey} must be a non-empty string or null.`
                    )
                );
            }
        }

        const isAllNullSection = !hasInvalidClassificationType && nullCount === CLASSIFICATION_KEYS.length;

        if (!hasInvalidClassificationType && nullCount > 0 && nullCount < CLASSIFICATION_KEYS.length) {
            errors.push(
                createStructuralError(
                    sectionPath,
                    "PARTIAL_NULL_CLASSIFICATION",
                    "field, domain, core_concept, and development_direction must either ALL be non-empty strings or ALL be null when no meaningful technological development exists."
                )
            );
        }

        if (!Array.isArray(section.labels)) {
            errors.push(
                createStructuralError(
                    `${sectionPath}.labels`,
                    "INVALID_LABELS_TYPE",
                    "labels must be an array."
                )
            );
            return;
        }

        if (isAllNullSection && section.labels.length > 0) {
            errors.push(
                createStructuralError(
                    `${sectionPath}.labels`,
                    "NULL_SECTION_WITH_LABELS",
                    "When field, domain, core_concept, and development_direction are null, labels must be an empty array []."
                )
            );
        }

        if (section.labels.length > 2) {
            errors.push(
                createStructuralError(
                    `${sectionPath}.labels`,
                    "MAX_LABELS_EXCEEDED",
                    `A section may contain at most 2 labels, but received ${section.labels.length}.`
                )
            );
        }

        const seenReuseIds = new Set();
        const seenNormalizedNames = new Set();

        section.labels.forEach((label, labelIndex) => {
            const labelPath = `${sectionPath}.labels[${labelIndex}]`;

            if (!isPlainObject(label)) {
                errors.push(
                    createStructuralError(
                        labelPath,
                        "INVALID_LABEL_TYPE",
                        "Each label must be an object."
                    )
                );
                return;
            }

            validateAllowedKeys(label, LABEL_KEYS, labelPath, errors);

            if (typeof label.decision !== "string" || !ALLOWED_DECISIONS.has(label.decision)) {
                errors.push(
                    createStructuralError(
                        `${labelPath}.decision`,
                        "INVALID_DECISION",
                        'decision must be either "REUSE" or "CREATE".'
                    )
                );
            }

            const validLabelId =
                label.label_id === null ||
                (Number.isInteger(label.label_id) && label.label_id > 0);

            if (!validLabelId) {
                errors.push(
                    createStructuralError(
                        `${labelPath}.label_id`,
                        "INVALID_LABEL_ID_TYPE",
                        "label_id must be a positive integer (for REUSE) or null (for CREATE)."
                    )
                );
            } else if (label.decision === "REUSE" && label.label_id === null) {
                errors.push(
                    createStructuralError(
                        `${labelPath}.label_id`,
                        "REUSE_MISSING_LABEL_ID",
                        "label_id must be a positive integer when decision is REUSE."
                    )
                );
            } else if (label.decision === "CREATE" && label.label_id !== null) {
                errors.push(
                    createStructuralError(
                        `${labelPath}.label_id`,
                        "CREATE_NON_NULL_LABEL_ID",
                        "label_id must be null when decision is CREATE."
                    )
                );
            }

            if (!isNonEmptyString(label.label_name)) {
                errors.push(
                    createStructuralError(
                        `${labelPath}.label_name`,
                        "INVALID_LABEL_NAME",
                        "label_name must be a non-empty string."
                    )
                );
            }

            if (!isNonEmptyString(label.label_description)) {
                errors.push(
                    createStructuralError(
                        `${labelPath}.label_description`,
                        "INVALID_LABEL_DESCRIPTION",
                        "label_description must be a non-empty string."
                    )
                );
            }

            if (
                typeof label.confidence !== "string" ||
                !CONFIDENCE_PATTERN.test(label.confidence)
            ) {
                errors.push(
                    createStructuralError(
                        `${labelPath}.confidence`,
                        "INVALID_CONFIDENCE",
                        'confidence must be a decimal string between "0" and "1" (e.g. "0.95").'
                    )
                );
            } else {
                const numericConfidence = Number(label.confidence);

                if (Number.isNaN(numericConfidence) || numericConfidence < 0 || numericConfidence > 1) {
                    errors.push(
                        createStructuralError(
                            `${labelPath}.confidence`,
                            "CONFIDENCE_OUT_OF_RANGE",
                            "confidence must be between 0 and 1 inclusive."
                        )
                    );
                }
            }

            // Detect duplicates within the same section
            if (label.decision === "REUSE" && Number.isInteger(label.label_id)) {
                if (seenReuseIds.has(label.label_id)) {
                    errors.push(
                        createStructuralError(
                            labelPath,
                            "DUPLICATE_LABEL_IN_SECTION",
                            `Duplicate REUSE label_id ${label.label_id} within the same section.`
                        )
                    );
                }
                seenReuseIds.add(label.label_id);
            }

            if (isNonEmptyString(label.label_name)) {
                const normalizedName = label.label_name.trim().toLowerCase().replace(/\s+/g, " ");

                if (seenNormalizedNames.has(normalizedName)) {
                    errors.push(
                        createStructuralError(
                            `${labelPath}.label_name`,
                            "DUPLICATE_LABEL_NAME_IN_SECTION",
                            `Duplicate label_name "${label.label_name}" within the same section.`
                        )
                    );
                }
                seenNormalizedNames.add(normalizedName);
            }
        });
    });

    return {
        valid: errors.length === 0,
        data: errors.length === 0 ? parsed : null,
        errors
    };
}

module.exports = {
    validateStructure
};
