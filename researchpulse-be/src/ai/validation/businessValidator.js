const prisma = require("../../config/prisma");

function createBusinessError(path, code, message, details = undefined) {
    const error = {
        layer: "BUSINESS",
        path,
        code,
        message
    };

    if (details !== undefined) {
        error.details = details;
    }

    return error;
}

function normalizeText(text) {
    return String(text || "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " ");
}

function buildLabelLookup(labels) {
    const byId = new Map();
    const byNormalizedName = new Map();

    for (const label of labels) {
        const normalizedName = normalizeText(label.name);
        const normalizedDescription = normalizeText(label.description);

        const entry = {
            id: label.id,
            name: label.name,
            description: label.description,
            normalizedName,
            normalizedDescription
        };

        byId.set(label.id, entry);
        byNormalizedName.set(normalizedName, entry);
    }

    return {
        byId,
        byNormalizedName
    };
}

/**
 * Business validation method specifically for REUSE labels.
 *
 * Ensures:
 * 1. label_id is not null and exists in Labels table.
 * 2. label_name matches the canonical name for that label_id.
 * 3. label_description matches the canonical description for that label_id.
 */
function validateReuseLabel(label, labelLookup, path) {
    const errors = [];

    if (!Number.isInteger(label.label_id) || label.label_id <= 0) {
        errors.push(
            createBusinessError(
                `${path}.label_id`,
                "REUSE_INVALID_LABEL_ID",
                "REUSE decision requires a valid non-null canonical label_id."
            )
        );
        return errors;
    }

    const canonical = labelLookup.byId.get(label.label_id);

    if (!canonical) {
        errors.push(
            createBusinessError(
                `${path}.label_id`,
                "REUSE_LABEL_NOT_FOUND",
                `Canonical label_id ${label.label_id} does not exist in the Labels table. Select an existing label_id from available_labels or use CREATE if no existing label matches.`
            )
        );
        return errors;
    }

    if (label.label_name !== canonical.name) {
        errors.push(
            createBusinessError(
                `${path}.label_name`,
                "REUSE_LABEL_NAME_MISMATCH",
                `REUSE label_name "${label.label_name}" does not match canonical name "${canonical.name}" for label_id ${canonical.id}. Preserve the exact canonical label_name.`,
                {
                    label_id: canonical.id,
                    expected_label_name: canonical.name,
                    received_label_name: label.label_name
                }
            )
        );
    }

    if (label.label_description !== canonical.description) {
        errors.push(
            createBusinessError(
                `${path}.label_description`,
                "REUSE_LABEL_DESCRIPTION_MISMATCH",
                `REUSE label_description does not match canonical description for label_id ${canonical.id}. Preserve the exact canonical label_description.`,
                {
                    label_id: canonical.id,
                    expected_label_description: canonical.description,
                    received_label_description: label.label_description
                }
            )
        );
    }

    return errors;
}

/**
 * Business validation method specifically for CREATE labels.
 *
 * Ensures:
 * 1. label_id is null (backend assigns the ID upon persistence).
 * 2. label_name and label_description are non-empty.
 * 3. Checks only whether the proposed label_name already exists in the Labels
 *    table (no fuzzy similarity checks). If the name does not exist, accept it.
 *    If the name already exists, flag CREATE_DUPLICATE_LABEL (same meaning)
 *    or CREATE_SEMANTIC_CONFLICT (different meaning).
 * 4. Ensures intra-newsletter consistency if the exact same new label name is
 *    proposed in multiple sections of the same newsletter.
 */
function validateCreateLabel(label, labelLookup, path, intraNewsletterCreates) {
    const errors = [];

    if (label.label_id !== null) {
        errors.push(
            createBusinessError(
                `${path}.label_id`,
                "CREATE_LABEL_ID_MUST_BE_NULL",
                "CREATE decision must have label_id set to null; the backend assigns the ID."
            )
        );
    }

    const trimmedName = typeof label.label_name === "string" ? label.label_name.trim() : "";
    const trimmedDescription =
        typeof label.label_description === "string" ? label.label_description.trim() : "";

    if (!trimmedName) {
        errors.push(
            createBusinessError(
                `${path}.label_name`,
                "CREATE_EMPTY_LABEL_NAME",
                "CREATE decision requires a non-empty label_name."
            )
        );
    }

    if (!trimmedDescription) {
        errors.push(
            createBusinessError(
                `${path}.label_description`,
                "CREATE_EMPTY_LABEL_DESCRIPTION",
                "CREATE decision requires a non-empty label_description."
            )
        );
    }

    if (!trimmedName || !trimmedDescription) {
        return errors;
    }

    const normalizedName = normalizeText(trimmedName);
    const normalizedDescription = normalizeText(trimmedDescription);

    // Check only whether the label name already exists in Labels
    const existingByName = labelLookup.byNormalizedName.get(normalizedName);

    if (existingByName) {
        if (normalizedDescription === existingByName.normalizedDescription) {
            errors.push(
                createBusinessError(
                    path,
                    "CREATE_DUPLICATE_LABEL",
                    `Proposed CREATE label "${trimmedName}" already exists in the catalogue as label_id ${existingByName.id} ("${existingByName.name}"). Switch decision to REUSE and return the exact canonical label_id, label_name, and label_description.`,
                    {
                        existing_label_id: existingByName.id,
                        existing_label_name: existingByName.name,
                        existing_label_description: existingByName.description
                    }
                )
            );
        } else {
            errors.push(
                createBusinessError(
                    path,
                    "CREATE_SEMANTIC_CONFLICT",
                    `Proposed CREATE label_name "${trimmedName}" already exists as label_id ${existingByName.id} ("${existingByName.name}"), but its description differs from the canonical description ("${existingByName.description}"). Review semantically: either REUSE label_id ${existingByName.id} if equivalent, or choose a distinct label_name if it represents a different direction.`,
                    {
                        existing_label_id: existingByName.id,
                        existing_label_name: existingByName.name,
                        existing_label_description: existingByName.description,
                        proposed_label_description: trimmedDescription
                    }
                )
            );
        }

        return errors;
    }

    // Intra-newsletter consistency if the same new label name appears across sections
    if (intraNewsletterCreates) {
        const previousCreate = intraNewsletterCreates.get(normalizedName);

        if (previousCreate) {
            const sameCanonicalText =
                previousCreate.label_name === trimmedName &&
                previousCreate.label_description === trimmedDescription;

            if (!sameCanonicalText) {
                errors.push(
                    createBusinessError(
                        path,
                        "CREATE_INTRA_NEWSLETTER_MISMATCH",
                        `Proposed CREATE label "${trimmedName}" was already proposed at ${previousCreate.path} with a different name casing or description. Use identical label_name and label_description across sections if they represent the same new direction, or use distinct names if they differ.`,
                        {
                            previous_path: previousCreate.path,
                            previous_label_name: previousCreate.label_name,
                            previous_label_description: previousCreate.label_description
                        }
                    )
                );
            }
        } else {
            intraNewsletterCreates.set(normalizedName, {
                path,
                label_name: trimmedName,
                label_description: trimmedDescription
            });
        }
    }

    return errors;
}

/**
 * Core Layer 2 validation given loaded database context (pure & unit-testable).
 */
function validateBusinessAgainstContext(parsedResponse, expectedInput, dbContext) {
    const errors = [];

    // A. Identity Validation
    if (parsedResponse.message_id !== expectedInput.message_id) {
        errors.push(
            createBusinessError(
                "$.message_id",
                "MESSAGE_ID_MISMATCH",
                `Returned message_id "${parsedResponse.message_id}" does not match expected input message_id "${expectedInput.message_id}".`
            )
        );
    }

    if (parsedResponse.resource_id !== expectedInput.resource_id) {
        errors.push(
            createBusinessError(
                "$.resource_id",
                "RESOURCE_ID_MISMATCH",
                `Returned resource_id ${parsedResponse.resource_id} does not match expected input resource_id ${expectedInput.resource_id}.`
            )
        );
    }

    if (!dbContext.sourceContent) {
        errors.push(
            createBusinessError(
                "$.message_id",
                "SOURCE_CONTENT_NOT_FOUND",
                `message_id "${expectedInput.message_id}" does not exist in SourceContent.`
            )
        );
    } else if (dbContext.sourceContent.isProcessed) {
        errors.push(
            createBusinessError(
                "$.message_id",
                "SOURCE_CONTENT_ALREADY_PROCESSED",
                `message_id "${expectedInput.message_id}" is already marked as processed.`
            )
        );
    }

    if (!dbContext.resource) {
        errors.push(
            createBusinessError(
                "$.resource_id",
                "RESOURCE_NOT_FOUND",
                `resource_id ${expectedInput.resource_id} does not exist in Resources.`
            )
        );
    }

    if (
        dbContext.sourceContent &&
        dbContext.resource &&
        dbContext.sourceContent.resourceId !== expectedInput.resource_id
    ) {
        errors.push(
            createBusinessError(
                "$.resource_id",
                "SOURCE_RESOURCE_MISMATCH",
                `SourceContent "${expectedInput.message_id}" belongs to resource_id ${dbContext.sourceContent.resourceId}, not ${expectedInput.resource_id}.`
            )
        );
    }

    // B & C. Label Validation (REUSE vs CREATE)
    const labelLookup = buildLabelLookup(dbContext.labels || []);
    const intraNewsletterCreates = new Map();

    parsedResponse.sections.forEach((section, sectionIndex) => {
        if (!Array.isArray(section.labels) || section.labels.length === 0) {
            return;
        }

        section.labels.forEach((label, labelIndex) => {
            const labelPath = `$.sections[${sectionIndex}].labels[${labelIndex}]`;

            if (label.decision === "REUSE") {
                errors.push(...validateReuseLabel(label, labelLookup, labelPath));
            } else if (label.decision === "CREATE") {
                errors.push(
                    ...validateCreateLabel(
                        label,
                        labelLookup,
                        labelPath,
                        intraNewsletterCreates
                    )
                );
            }
        });
    });

    return {
        valid: errors.length === 0,
        errors
    };
}

/**
 * Layer 2: Business Validation against PostgreSQL inside a Prisma transaction.
 */
async function validateBusiness(parsedResponse, expectedInput, tx = null) {
    const loadContext = async (client) => {
        const [sourceContent, resource, labels] = await Promise.all([
            client.sourceContent.findUnique({
                where: {
                    messageId: expectedInput.message_id
                },
                select: {
                    id: true,
                    messageId: true,
                    resourceId: true,
                    isProcessed: true,
                    status: true
                }
            }),
            client.resource.findUnique({
                where: {
                    id: expectedInput.resource_id
                },
                select: {
                    id: true,
                    name: true
                }
            }),
            client.label.findMany({
                select: {
                    id: true,
                    name: true,
                    description: true
                },
                orderBy: {
                    id: "asc"
                }
            })
        ]);

        return { sourceContent, resource, labels };
    };

    const dbContext = tx
        ? await loadContext(tx)
        : await prisma.$transaction((client) => loadContext(client));

    return validateBusinessAgainstContext(parsedResponse, expectedInput, dbContext);
}

module.exports = {
    normalizeText,
    buildLabelLookup,
    validateReuseLabel,
    validateCreateLabel,
    validateBusinessAgainstContext,
    validateBusiness
};
