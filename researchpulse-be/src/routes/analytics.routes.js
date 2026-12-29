const express = require("express");
const prisma = require("../config/prisma");

const router = express.Router();

/**
 * Create a clean, readable plain-text excerpt from raw newsletter body.
 */
function buildExcerpt(content, maxLength = 260) {
    if (!content) return "";

    const cleaned = content
        .replace(/https?:\/\/\S+/g, "")
        .replace(/[\r\n\t]+/g, " ")
        .replace(/\s{2,}/g, " ")
        .trim();

    if (cleaned.length <= maxLength) {
        return cleaned;
    }

    return `${cleaned.slice(0, maxLength).trimEnd()}...`;
}

function formatDateKey(date) {
    return new Date(date).toISOString().slice(0, 10);
}

// GET /api/dashboard
router.get("/dashboard", async (req, res) => {
    try {
        const data = await prisma.$transaction(async (tx) => {
            const resources = await tx.resource.findMany({
                include: { emailSyncState: true },
                orderBy: { id: "asc" }
            });
            const labels = await tx.label.findMany({
                select: { id: true, name: true, description: true, createdAt: true },
                orderBy: { id: "asc" }
            });
            const sourceContents = await tx.sourceContent.findMany({
                select: {
                    id: true,
                    messageId: true,
                    resourceId: true,
                    isProcessed: true,
                    status: true,
                    createdAt: true,
                    content: true,
                    resource: {
                        select: { id: true, name: true, sourceEmail: true }
                    },
                    resourceLabels: {
                        select: {
                            labelId: true,
                            occurrenceCount: true,
                            label: {
                                select: { id: true, name: true }
                            }
                        }
                    }
                },
                orderBy: [{ createdAt: "desc" }, { id: "desc" }]
            });
            const resourceLabels = await tx.resourceLabel.findMany({
                include: {
                    label: { select: { id: true, name: true, description: true } },
                    sourceContent: { select: { createdAt: true } }
                }
            });

            const totalNewsletters = sourceContents.length;
            const processedNewsletters = sourceContents.filter((s) => s.isProcessed).length;
            const unprocessedNewsletters = totalNewsletters - processedNewsletters;
            const failedNewsletters = sourceContents.filter((s) => s.status === "failed").length;
            const processingNewsletters = sourceContents.filter((s) => s.status === "processing").length;
            const totalOccurrences = resourceLabels.reduce(
                (sum, rl) => sum + rl.occurrenceCount,
                0
            );

            // Aggregate top labels globally
            const labelStatsMap = new Map();
            for (const rl of resourceLabels) {
                const entry = labelStatsMap.get(rl.labelId) || {
                    labelId: rl.label.id,
                    labelName: rl.label.name,
                    labelDescription: rl.label.description,
                    totalOccurrences: 0,
                    newsletterIds: new Set(),
                    resourceIds: new Set()
                };
                entry.totalOccurrences += rl.occurrenceCount;
                entry.newsletterIds.add(rl.messageId);
                entry.resourceIds.add(rl.resourceId);
                labelStatsMap.set(rl.labelId, entry);
            }

            const topLabels = Array.from(labelStatsMap.values())
                .map((entry) => ({
                    labelId: entry.labelId,
                    labelName: entry.labelName,
                    labelDescription: entry.labelDescription,
                    totalOccurrences: entry.totalOccurrences,
                    newsletterCount: entry.newsletterIds.size,
                    sourceCount: entry.resourceIds.size
                }))
                .sort((a, b) => b.totalOccurrences - a.totalOccurrences)
                .slice(0, 8);

            // Per-source breakdown
            const sourceBreakdown = resources.map((resource) => {
                const srcContents = sourceContents.filter((s) => s.resourceId === resource.id);
                const srcLabels = resourceLabels.filter((rl) => rl.resourceId === resource.id);
                const uniqueLabelIds = new Set(srcLabels.map((rl) => rl.labelId));
                const occurrences = srcLabels.reduce((sum, rl) => sum + rl.occurrenceCount, 0);
                const processed = srcContents.filter((s) => s.isProcessed).length;

                return {
                    id: resource.id,
                    name: resource.name,
                    sourceEmail: resource.sourceEmail,
                    lastFetchedAt: resource.emailSyncState?.lastFetchedAt || null,
                    totalNewsletters: srcContents.length,
                    processedNewsletters: processed,
                    unprocessedNewsletters: srcContents.length - processed,
                    uniqueLabels: uniqueLabelIds.size,
                    totalOccurrences: occurrences
                };
            });

            // Activity timeline by date
            const timelineMap = new Map();
            for (const sc of sourceContents) {
                const dateKey = formatDateKey(sc.createdAt);
                const entry = timelineMap.get(dateKey) || {
                    date: dateKey,
                    newsletters: 0,
                    processed: 0,
                    occurrences: 0
                };
                entry.newsletters += 1;
                if (sc.isProcessed) entry.processed += 1;
                entry.occurrences += sc.resourceLabels.reduce(
                    (sum, rl) => sum + rl.occurrenceCount,
                    0
                );
                timelineMap.set(dateKey, entry);
            }

            const activityTimeline = Array.from(timelineMap.values()).sort((a, b) =>
                a.date.localeCompare(b.date)
            );

            // Recent newsletters
            const recentNewsletters = sourceContents.slice(0, 5).map((sc) => ({
                id: sc.id,
                messageId: sc.messageId,
                resourceId: sc.resourceId,
                resourceName: sc.resource.name,
                isProcessed: sc.isProcessed,
                status: sc.status,
                createdAt: sc.createdAt,
                excerpt: buildExcerpt(sc.content, 160),
                labelCount: sc.resourceLabels.length,
                totalOccurrences: sc.resourceLabels.reduce(
                    (sum, rl) => sum + rl.occurrenceCount,
                    0
                )
            }));

            return {
                summary: {
                    totalNewsletters,
                    processedNewsletters,
                    unprocessedNewsletters,
                    failedNewsletters,
                    processingNewsletters,
                    totalSources: resources.length,
                    totalLabels: labels.length,
                    totalOccurrences
                },
                topLabels,
                sourceBreakdown,
                activityTimeline,
                recentNewsletters
            };
        });

        res.status(200).json({ success: true, ...data });
    } catch (error) {
        console.error("Dashboard API Error:", error);
        res.status(500).json({
            success: false,
            message: "Failed to load dashboard data",
            error: error.message
        });
    }
});

// GET /api/resources
router.get("/resources", async (req, res) => {
    try {
        const resources = await prisma.$transaction(async (tx) => {
            const allResources = await tx.resource.findMany({
                include: { emailSyncState: true },
                orderBy: { id: "asc" }
            });
            const allContents = await tx.sourceContent.findMany({
                select: { id: true, resourceId: true, isProcessed: true, status: true }
            });
            const allResourceLabels = await tx.resourceLabel.findMany({
                select: { resourceId: true, labelId: true, occurrenceCount: true }
            });

            return allResources.map((resource) => {
                const contents = allContents.filter((c) => c.resourceId === resource.id);
                const rLabels = allResourceLabels.filter((rl) => rl.resourceId === resource.id);
                const processedCount = contents.filter((c) => c.isProcessed).length;
                const uniqueLabelIds = new Set(rLabels.map((rl) => rl.labelId));
                const totalOccurrences = rLabels.reduce(
                    (sum, rl) => sum + rl.occurrenceCount,
                    0
                );

                return {
                    id: resource.id,
                    name: resource.name,
                    sourceEmail: resource.sourceEmail,
                    isActive: resource.isActive,
                    createdAt: resource.createdAt,
                    lastFetchedAt: resource.emailSyncState?.lastFetchedAt || null,
                    totalNewsletters: contents.length,
                    processedNewsletters: processedCount,
                    unprocessedNewsletters: contents.length - processedCount,
                    uniqueLabels: uniqueLabelIds.size,
                    totalOccurrences
                };
            });
        });

        res.status(200).json({ success: true, resources });
    } catch (error) {
        console.error("Resources API Error:", error);
        res.status(500).json({
            success: false,
            message: "Failed to load newsletter sources",
            error: error.message
        });
    }
});

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// POST /api/resources (Create a new newsletter source)
router.post("/resources", async (req, res) => {
    try {
        const rawName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
        const rawEmail =
            typeof req.body?.sourceEmail === "string"
                ? req.body.sourceEmail.trim().toLowerCase()
                : "";

        if (!rawName) {
            return res.status(400).json({
                success: false,
                message: "Source name is required."
            });
        }

        if (!rawEmail || !EMAIL_PATTERN.test(rawEmail)) {
            return res.status(400).json({
                success: false,
                message: "A valid sender email address is required."
            });
        }

        const created = await prisma.$transaction(async (tx) => {
            const existing = await tx.resource.findFirst({
                where: {
                    sourceEmail: {
                        equals: rawEmail,
                        mode: "insensitive"
                    }
                }
            });

            if (existing) {
                const dupErr = new Error(
                    `A source with sender email "${rawEmail}" already exists (${existing.name}).`
                );
                dupErr.statusCode = 409;
                throw dupErr;
            }

            const resource = await tx.resource.create({
                data: {
                    name: rawName,
                    sourceEmail: rawEmail,
                    isActive: true
                }
            });

            await tx.emailSyncState.create({
                data: {
                    resourceId: resource.id,
                    lastFetchedAt: null
                }
            });

            return resource;
        });

        res.status(201).json({
            success: true,
            resource: {
                ...created,
                lastFetchedAt: null,
                totalNewsletters: 0,
                processedNewsletters: 0,
                unprocessedNewsletters: 0,
                uniqueLabels: 0,
                totalOccurrences: 0
            }
        });
    } catch (error) {
        const statusCode = error.statusCode || 500;
        console.error("Create Resource API Error:", error);
        res.status(statusCode).json({
            success: false,
            message: error.message || "Failed to create newsletter source",
            error: error.message
        });
    }
});

// PATCH /api/resources/:id (Update source name, sender email, or active status)
router.patch("/resources/:id", async (req, res) => {
    try {
        const resourceId = Number(req.params.id);
        if (!Number.isInteger(resourceId) || resourceId <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid resource ID."
            });
        }

        const updates = {};

        if (req.body?.name !== undefined) {
            const trimmedName =
                typeof req.body.name === "string" ? req.body.name.trim() : "";
            if (!trimmedName) {
                return res.status(400).json({
                    success: false,
                    message: "Source name cannot be empty."
                });
            }
            updates.name = trimmedName;
        }

        if (req.body?.sourceEmail !== undefined) {
            const trimmedEmail =
                typeof req.body.sourceEmail === "string"
                    ? req.body.sourceEmail.trim().toLowerCase()
                    : "";
            if (!trimmedEmail || !EMAIL_PATTERN.test(trimmedEmail)) {
                return res.status(400).json({
                    success: false,
                    message: "A valid sender email address is required."
                });
            }
            updates.sourceEmail = trimmedEmail;
        }

        if (req.body?.isActive !== undefined) {
            if (typeof req.body.isActive !== "boolean") {
                return res.status(400).json({
                    success: false,
                    message: "isActive must be a boolean."
                });
            }
            updates.isActive = req.body.isActive;
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({
                success: false,
                message: "No valid fields provided for update."
            });
        }

        const updated = await prisma.$transaction(async (tx) => {
            const existing = await tx.resource.findUnique({
                where: { id: resourceId }
            });

            if (!existing) {
                const notFound = new Error(`Resource with ID ${resourceId} not found.`);
                notFound.statusCode = 404;
                throw notFound;
            }

            if (updates.sourceEmail && updates.sourceEmail !== existing.sourceEmail.toLowerCase()) {
                const duplicate = await tx.resource.findFirst({
                    where: {
                        sourceEmail: {
                            equals: updates.sourceEmail,
                            mode: "insensitive"
                        },
                        id: { not: resourceId }
                    }
                });

                if (duplicate) {
                    const dupErr = new Error(
                        `Another source ("${duplicate.name}") already uses "${updates.sourceEmail}".`
                    );
                    dupErr.statusCode = 409;
                    throw dupErr;
                }
            }

            return tx.resource.update({
                where: { id: resourceId },
                data: updates
            });
        });

        res.status(200).json({ success: true, resource: updated });
    } catch (error) {
        const statusCode = error.statusCode || 500;
        console.error("Update Resource API Error:", error);
        res.status(statusCode).json({
            success: false,
            message: error.message || "Failed to update newsletter source",
            error: error.message
        });
    }
});

// DELETE /api/resources/:id (Safe delete only when no historical newsletters depend on the source)
router.delete("/resources/:id", async (req, res) => {
    try {
        const resourceId = Number(req.params.id);
        if (!Number.isInteger(resourceId) || resourceId <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid resource ID."
            });
        }

        await prisma.$transaction(async (tx) => {
            const existing = await tx.resource.findUnique({
                where: { id: resourceId }
            });

            if (!existing) {
                const notFound = new Error(`Resource with ID ${resourceId} not found.`);
                notFound.statusCode = 404;
                throw notFound;
            }

            const newsletterCount = await tx.sourceContent.count({
                where: { resourceId }
            });

            if (newsletterCount > 0) {
                const conflict = new Error(
                    `Cannot delete "${existing.name}" because ${newsletterCount} collected newsletter(s) depend on it. Disable the source instead to preserve historical analytics.`
                );
                conflict.statusCode = 409;
                throw conflict;
            }

            await tx.emailSyncState.deleteMany({
                where: { resourceId }
            });

            await tx.resource.delete({
                where: { id: resourceId }
            });
        });

        res.status(200).json({
            success: true,
            message: "Newsletter source deleted."
        });
    } catch (error) {
        const statusCode = error.statusCode || 500;
        console.error("Delete Resource API Error:", error);
        res.status(statusCode).json({
            success: false,
            message: error.message || "Failed to delete newsletter source",
            error: error.message
        });
    }
});

// GET /api/resources/:id/analytics
router.get("/resources/:id/analytics", async (req, res) => {
    try {
        const resourceId = Number(req.params.id);

        if (!Number.isInteger(resourceId) || resourceId <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid resource ID."
            });
        }

        const analytics = await prisma.$transaction(async (tx) => {
            const resource = await tx.resource.findUnique({
                where: { id: resourceId },
                include: { emailSyncState: true }
            });

            if (!resource) {
                return null;
            }

            const sourceContents = await tx.sourceContent.findMany({
                where: { resourceId },
                select: {
                    id: true,
                    messageId: true,
                    isProcessed: true,
                    status: true,
                    createdAt: true
                },
                orderBy: [{ createdAt: "asc" }, { id: "asc" }]
            });
            const resourceLabels = await tx.resourceLabel.findMany({
                where: { resourceId },
                include: {
                    label: {
                        select: { id: true, name: true, description: true }
                    },
                    sourceContent: {
                        select: { messageId: true, createdAt: true }
                    }
                }
            });

            const totalNewsletters = sourceContents.length;
            const processedNewsletters = sourceContents.filter((s) => s.isProcessed).length;
            const unprocessedNewsletters = totalNewsletters - processedNewsletters;
            const totalOccurrences = resourceLabels.reduce(
                (sum, rl) => sum + rl.occurrenceCount,
                0
            );

            // Aggregate per-label trend stats for this source
            const labelMap = new Map();
            for (const rl of resourceLabels) {
                const existing = labelMap.get(rl.labelId) || {
                    labelId: rl.label.id,
                    labelName: rl.label.name,
                    labelDescription: rl.label.description,
                    totalOccurrences: 0,
                    newsletterIds: new Set()
                };
                existing.totalOccurrences += rl.occurrenceCount;
                existing.newsletterIds.add(rl.messageId);
                labelMap.set(rl.labelId, existing);
            }

            const rankedLabels = Array.from(labelMap.values())
                .map((entry) => ({
                    labelId: entry.labelId,
                    labelName: entry.labelName,
                    labelDescription: entry.labelDescription,
                    totalOccurrences: entry.totalOccurrences,
                    newsletterCount: entry.newsletterIds.size,
                    sharePercent:
                        totalOccurrences > 0
                            ? Number(((entry.totalOccurrences / totalOccurrences) * 100).toFixed(1))
                            : 0
                }))
                .sort((a, b) => b.totalOccurrences - a.totalOccurrences);

            // Visualization 1: Horizontal Bar Chart (top 12 labels)
            const horizontalBarData = rankedLabels.slice(0, 12);

            // Visualization 2: Pie / Donut Chart (top 7 + "Other" slice if needed)
            const topPieSlices = rankedLabels.slice(0, 7).map((item) => ({
                labelId: item.labelId,
                name: item.labelName,
                value: item.totalOccurrences,
                sharePercent: item.sharePercent
            }));

            if (rankedLabels.length > 7) {
                const otherOccurrences = rankedLabels
                    .slice(7)
                    .reduce((sum, item) => sum + item.totalOccurrences, 0);
                topPieSlices.push({
                    labelId: null,
                    name: "Other Directions",
                    value: otherOccurrences,
                    sharePercent:
                        totalOccurrences > 0
                            ? Number(((otherOccurrences / totalOccurrences) * 100).toFixed(1))
                            : 0
                });
            }

            // Visualization 3: Trend Momentum / Coverage Chart
            // Per-date (or per-issue) progression of occurrences and distinct labels
            const timelineMap = new Map();
            for (const sc of sourceContents) {
                if (!sc.isProcessed) continue;
                const dateKey = formatDateKey(sc.createdAt);
                const bucket = timelineMap.get(dateKey) || {
                    date: dateKey,
                    newsletters: 0,
                    totalOccurrences: 0,
                    uniqueLabelIds: new Set()
                };
                bucket.newsletters += 1;
                timelineMap.set(dateKey, bucket);
            }

            for (const rl of resourceLabels) {
                const dateKey = formatDateKey(rl.sourceContent.createdAt);
                const bucket = timelineMap.get(dateKey) || {
                    date: dateKey,
                    newsletters: 0,
                    totalOccurrences: 0,
                    uniqueLabelIds: new Set()
                };
                bucket.totalOccurrences += rl.occurrenceCount;
                bucket.uniqueLabelIds.add(rl.labelId);
                timelineMap.set(dateKey, bucket);
            }

            const timelineData = Array.from(timelineMap.values())
                .map((b) => ({
                    date: b.date,
                    newsletters: b.newsletters,
                    totalOccurrences: b.totalOccurrences,
                    uniqueLabels: b.uniqueLabelIds.size
                }))
                .sort((a, b) => a.date.localeCompare(b.date));

            // Also provide radar / newsletter-coverage comparison for top 6 labels
            // (Occurrences vs Newsletter Mentions)
            const coverageData = rankedLabels.slice(0, 6).map((item) => ({
                labelName: item.labelName,
                shortName:
                    item.labelName.length > 22
                        ? `${item.labelName.slice(0, 20)}...`
                        : item.labelName,
                occurrences: item.totalOccurrences,
                newsletters: item.newsletterCount
            }));

            return {
                resource: {
                    id: resource.id,
                    name: resource.name,
                    sourceEmail: resource.sourceEmail,
                    lastFetchedAt: resource.emailSyncState?.lastFetchedAt || null
                },
                kpis: {
                    totalNewsletters,
                    processedNewsletters,
                    unprocessedNewsletters,
                    uniqueLabels: rankedLabels.length,
                    totalOccurrences,
                    avgOccurrencesPerNewsletter:
                        processedNewsletters > 0
                            ? Number((totalOccurrences / processedNewsletters).toFixed(1))
                            : 0
                },
                charts: {
                    horizontalBar: horizontalBarData,
                    pieDistribution: topPieSlices,
                    timeline: timelineData,
                    coverageComparison: coverageData
                },
                allLabels: rankedLabels
            };
        });

        if (!analytics) {
            return res.status(404).json({
                success: false,
                message: `Resource with ID ${resourceId} not found.`
            });
        }

        res.status(200).json({ success: true, ...analytics });
    } catch (error) {
        console.error("Resource Analytics API Error:", error);
        res.status(500).json({
            success: false,
            message: "Failed to load source analytics",
            error: error.message
        });
    }
});

// GET /api/newsletters?processed=all|true|false&resourceId=...&search=...
router.get("/newsletters", async (req, res) => {
    try {
        const { processed = "all", resourceId, search } = req.query;

        const where = {};

        if (processed === "true") {
            where.isProcessed = true;
        } else if (processed === "false") {
            where.isProcessed = false;
        }

        if (resourceId !== undefined && resourceId !== "" && resourceId !== "all") {
            const parsedResourceId = Number(resourceId);
            if (!Number.isInteger(parsedResourceId) || parsedResourceId <= 0) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid resourceId query parameter."
                });
            }
            where.resourceId = parsedResourceId;
        }

        if (typeof search === "string" && search.trim().length > 0) {
            const term = search.trim();
            where.OR = [
                { content: { contains: term, mode: "insensitive" } },
                { messageId: { contains: term, mode: "insensitive" } },
                {
                    resourceLabels: {
                        some: {
                            label: {
                                name: { contains: term, mode: "insensitive" }
                            }
                        }
                    }
                }
            ];
        }

        const result = await prisma.$transaction(async (tx) => {
            const countWhere = {};
            if (where.resourceId) {
                countWhere.resourceId = where.resourceId;
            }

            const records = await tx.sourceContent.findMany({
                where,
                include: {
                    resource: {
                        select: { id: true, name: true, sourceEmail: true }
                    },
                    resourceLabels: {
                        include: {
                            label: {
                                select: { id: true, name: true, description: true }
                            }
                        },
                        orderBy: { occurrenceCount: "desc" }
                    }
                },
                orderBy: [{ createdAt: "desc" }, { id: "desc" }]
            });
            const totalAll = await tx.sourceContent.count({ where: countWhere });
            const totalProcessed = await tx.sourceContent.count({
                where: { ...countWhere, isProcessed: true }
            });

            const newsletters = records.map((record) => {
                const labels = record.resourceLabels.map((rl) => ({
                    labelId: rl.label.id,
                    labelName: rl.label.name,
                    labelDescription: rl.label.description,
                    occurrenceCount: rl.occurrenceCount
                }));

                return {
                    id: record.id,
                    messageId: record.messageId,
                    resourceId: record.resourceId,
                    resourceName: record.resource.name,
                    sourceEmail: record.resource.sourceEmail,
                    isProcessed: record.isProcessed,
                    status: record.status,
                    createdAt: record.createdAt,
                    excerpt: buildExcerpt(record.content, 280),
                    contentLength: record.content.length,
                    totalOccurrences: labels.reduce((sum, l) => sum + l.occurrenceCount, 0),
                    labels
                };
            });

            return {
                counts: {
                    all: totalAll,
                    processed: totalProcessed,
                    unprocessed: totalAll - totalProcessed
                },
                newsletters
            };
        });

        res.status(200).json({ success: true, ...result });
    } catch (error) {
        console.error("Newsletters API Error:", error);
        res.status(500).json({
            success: false,
            message: "Failed to load newsletters",
            error: error.message
        });
    }
});

// GET /api/newsletters/:messageId
router.get("/newsletters/:messageId", async (req, res) => {
    try {
        const { messageId } = req.params;

        const record = await prisma.$transaction(async (tx) => {
            return tx.sourceContent.findUnique({
                where: { messageId },
                include: {
                    resource: {
                        select: { id: true, name: true, sourceEmail: true }
                    },
                    resourceLabels: {
                        include: {
                            label: {
                                select: { id: true, name: true, description: true }
                            }
                        },
                        orderBy: { occurrenceCount: "desc" }
                    }
                }
            });
        });

        if (!record) {
            return res.status(404).json({
                success: false,
                message: `Newsletter "${messageId}" not found.`
            });
        }

        const labels = record.resourceLabels.map((rl) => ({
            labelId: rl.label.id,
            labelName: rl.label.name,
            labelDescription: rl.label.description,
            occurrenceCount: rl.occurrenceCount
        }));

        res.status(200).json({
            success: true,
            newsletter: {
                id: record.id,
                messageId: record.messageId,
                resourceId: record.resourceId,
                resourceName: record.resource.name,
                sourceEmail: record.resource.sourceEmail,
                isProcessed: record.isProcessed,
                status: record.status,
                createdAt: record.createdAt,
                content: record.content,
                totalOccurrences: labels.reduce((sum, l) => sum + l.occurrenceCount, 0),
                labels
            }
        });
    } catch (error) {
        console.error("Newsletter Detail API Error:", error);
        res.status(500).json({
            success: false,
            message: "Failed to load newsletter details",
            error: error.message
        });
    }
});

// GET /api/labels?search=...
router.get("/labels", async (req, res) => {
    try {
        const { search } = req.query;

        const where = {};
        if (typeof search === "string" && search.trim().length > 0) {
            const term = search.trim();
            where.OR = [
                { name: { contains: term, mode: "insensitive" } },
                { description: { contains: term, mode: "insensitive" } }
            ];
        }

        const labels = await prisma.$transaction(async (tx) => {
            const records = await tx.label.findMany({
                where,
                include: {
                    resourceLabels: {
                        include: {
                            resource: {
                                select: { id: true, name: true }
                            }
                        }
                    }
                },
                orderBy: { name: "asc" }
            });

            return records.map((label) => {
                const sourceMap = new Map();
                const newsletterIds = new Set();
                let totalOccurrences = 0;

                for (const rl of label.resourceLabels) {
                    totalOccurrences += rl.occurrenceCount;
                    newsletterIds.add(rl.messageId);

                    const src = sourceMap.get(rl.resource.id) || {
                        resourceId: rl.resource.id,
                        resourceName: rl.resource.name,
                        occurrences: 0
                    };
                    src.occurrences += rl.occurrenceCount;
                    sourceMap.set(rl.resource.id, src);
                }

                return {
                    id: label.id,
                    name: label.name,
                    description: label.description,
                    createdAt: label.createdAt,
                    totalOccurrences,
                    newsletterCount: newsletterIds.size,
                    sources: Array.from(sourceMap.values()).sort(
                        (a, b) => b.occurrences - a.occurrences
                    )
                };
            });
        });

        res.status(200).json({
            success: true,
            total: labels.length,
            labels
        });
    } catch (error) {
        console.error("Labels API Error:", error);
        res.status(500).json({
            success: false,
            message: "Failed to load labels",
            error: error.message
        });
    }
});

module.exports = router;
