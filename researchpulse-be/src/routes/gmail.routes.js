const express = require("express");
const { google } = require("googleapis");

const oauth2Client = require("../config/google");
const prisma = require("../config/prisma");

const router = express.Router();

const gmail = google.gmail({
    version: "v1",
    auth: oauth2Client
});

const INITIAL_LOOKBACK_DAYS = Number(process.env.GMAIL_INITIAL_LOOKBACK_DAYS) || 30;

// Decode Base64URL email body
function decodeBody(data) {
    return Buffer.from(data, "base64url").toString("utf-8");
}

// Extract plain-text email content recursively
function extractEmailBody(payload) {
    if (!payload) return "";

    if (payload.mimeType === "text/plain" && payload.body?.data) {
        return decodeBody(payload.body.data);
    }

    if (payload.parts) {
        for (const part of payload.parts) {
            const content = extractEmailBody(part);
            if (content) return content;
        }
    }

    return "";
}

// Convert timestamp into Gmail after:YYYY/MM/DD format
function getGmailDate(timestamp) {
    return new Date(timestamp)
        .toISOString()
        .slice(0, 10)
        .replace(/-/g, "/");
}

/**
 * Synchronize newsletters from Gmail for one configured Resource record.
 * Preserves duplicate prevention (by unique messageId), never triggers AI
 * analysis automatically, and supports both previously synced and brand-new
 * sources (which start with a configurable lookback window).
 */
async function syncResourceEmails(resource) {
    const syncStartedAt = new Date();
    const resourceId = resource.id;
    const sender = resource.sourceEmail;

    console.log(`\nSyncing emails for "${resource.name}" (${sender})`);

    const syncState = await prisma.emailSyncState.findUnique({
        where: { resourceId }
    });

    const lastFetchedAt = syncState?.lastFetchedAt || null;

    // 24-hour overlap window for existing sources; initial lookback for brand-new sources
    const searchFrom = lastFetchedAt
        ? new Date(lastFetchedAt.getTime() - 24 * 60 * 60 * 1000)
        : new Date(
              syncStartedAt.getTime() -
                  INITIAL_LOOKBACK_DAYS * 24 * 60 * 60 * 1000
          );

    const query = `in:anywhere from:${sender} after:${getGmailDate(searchFrom)}`;
    console.log("Gmail query:", query);

    let pageToken = undefined;
    let discoveredCount = 0;
    let storedCount = 0;
    let skippedCount = 0;
    const emails = [];

    do {
        const response = await gmail.users.messages.list({
            userId: "me",
            maxResults: 100,
            q: query,
            pageToken
        });

        const messages = response.data.messages || [];
        discoveredCount += messages.length;
        console.log("Messages found in page:", messages.length);

        for (const message of messages) {
            const emailResponse = await gmail.users.messages.get({
                userId: "me",
                id: message.id,
                format: "full"
            });

            const email = emailResponse.data;
            const emailTimestamp = Number(email.internalDate);

            if (!emailTimestamp) {
                skippedCount++;
                continue;
            }

            // Filter using exact timestamp boundaries
            if (
                (lastFetchedAt && emailTimestamp <= lastFetchedAt.getTime()) ||
                emailTimestamp > syncStartedAt.getTime()
            ) {
                skippedCount++;
                continue;
            }

            // Duplicate prevention by unique messageId
            const existingEmail = await prisma.sourceContent.findUnique({
                where: { messageId: email.id },
                select: { id: true }
            });

            if (existingEmail) {
                skippedCount++;
                continue;
            }

            const headers = email.payload?.headers || [];
            const getHeader = (name) => {
                const header = headers.find(
                    (h) => h.name.toLowerCase() === name.toLowerCase()
                );
                return header ? header.value : null;
            };

            const body = extractEmailBody(email.payload);

            const content = await prisma.sourceContent.create({
                data: {
                    messageId: email.id,
                    content: body || email.snippet || "",
                    resourceId
                }
            });

            storedCount++;

            emails.push({
                id: email.id,
                sender: getHeader("From"),
                subject: getHeader("Subject"),
                date: getHeader("Date"),
                internalDate: emailTimestamp,
                resourceId,
                resourceName: resource.name,
                content: content.content
            });

            console.log(`Stored: ${getHeader("Subject")}`);
        }

        pageToken = response.data.nextPageToken;
    } while (pageToken);

    // Upsert synchronization timestamp only after all pages succeed
    await prisma.emailSyncState.upsert({
        where: { resourceId },
        create: {
            resourceId,
            lastFetchedAt: syncStartedAt
        },
        update: {
            lastFetchedAt: syncStartedAt
        }
    });

    const completedAt = new Date();

    console.log("--------------------------------");
    console.log("Resource:", resource.name);
    console.log("Resource ID:", resourceId);
    console.log("Discovered:", discoveredCount);
    console.log("Stored:", storedCount);
    console.log("Skipped:", skippedCount);
    console.log("Updated timestamp:", syncStartedAt);
    console.log("--------------------------------");

    return {
        resourceId,
        resourceName: resource.name,
        sourceEmail: sender,
        status: "completed",
        startedAt: syncStartedAt.toISOString(),
        completedAt: completedAt.toISOString(),
        discoveredCount,
        storedCount,
        skippedCount,
        emails
    };
}

async function handleFetchRequest(req, res) {
    try {
        const rawResourceId =
            req.body?.resourceId ?? req.query?.resourceId ?? null;

        let targetResources = [];

        if (rawResourceId !== null && rawResourceId !== undefined && rawResourceId !== "") {
            const parsedId = Number(rawResourceId);
            if (!Number.isInteger(parsedId) || parsedId <= 0) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid resourceId."
                });
            }

            const resource = await prisma.resource.findUnique({
                where: { id: parsedId }
            });

            if (!resource) {
                return res.status(404).json({
                    success: false,
                    message: `Newsletter source with ID ${parsedId} not found.`
                });
            }

            if (!resource.isActive) {
                return res.status(400).json({
                    success: false,
                    message: `Source "${resource.name}" is currently disabled. Enable it in Sources before fetching.`
                });
            }

            targetResources = [resource];
        } else {
            targetResources = await prisma.resource.findMany({
                where: { isActive: true },
                orderBy: { id: "asc" }
            });
        }

        if (targetResources.length === 0) {
            return res.status(200).json({
                success: true,
                total: 0,
                totalDiscovered: 0,
                totalStored: 0,
                totalSkipped: 0,
                emails: [],
                sourceResults: []
            });
        }

        const allEmails = [];
        const sourceResults = [];

        for (const resource of targetResources) {
            const startedAt = new Date().toISOString();
            try {
                const syncResult = await syncResourceEmails(resource);
                allEmails.push(...syncResult.emails);
                sourceResults.push({
                    resourceId: syncResult.resourceId,
                    resourceName: syncResult.resourceName,
                    sourceEmail: syncResult.sourceEmail,
                    status: "completed",
                    startedAt: syncResult.startedAt,
                    completedAt: syncResult.completedAt,
                    discoveredCount: syncResult.discoveredCount,
                    storedCount: syncResult.storedCount,
                    skippedCount: syncResult.skippedCount,
                    error: null
                });
            } catch (sourceError) {
                console.error(
                    `Gmail sync failed for "${resource.name}":`,
                    sourceError
                );

                // If fetching a single source, return an error response directly
                if (targetResources.length === 1) {
                    return res.status(500).json({
                        success: false,
                        message:
                            sourceError.message ||
                            `Failed to fetch newsletters for ${resource.name}`,
                        error: sourceError.message,
                        sourceResults: [
                            {
                                resourceId: resource.id,
                                resourceName: resource.name,
                                sourceEmail: resource.sourceEmail,
                                status: "failed",
                                startedAt,
                                completedAt: new Date().toISOString(),
                                discoveredCount: 0,
                                storedCount: 0,
                                skippedCount: 0,
                                error: sourceError.message
                            }
                        ]
                    });
                }

                // For Fetch All, isolate failure so other sources still sync
                sourceResults.push({
                    resourceId: resource.id,
                    resourceName: resource.name,
                    sourceEmail: resource.sourceEmail,
                    status: "failed",
                    startedAt,
                    completedAt: new Date().toISOString(),
                    discoveredCount: 0,
                    storedCount: 0,
                    skippedCount: 0,
                    error: sourceError.message || "Failed to fetch emails."
                });
            }
        }

        const totalDiscovered = sourceResults.reduce(
            (sum, r) => sum + r.discoveredCount,
            0
        );
        const totalStored = sourceResults.reduce(
            (sum, r) => sum + r.storedCount,
            0
        );
        const totalSkipped = sourceResults.reduce(
            (sum, r) => sum + r.skippedCount,
            0
        );
        const failedCount = sourceResults.filter(
            (r) => r.status === "failed"
        ).length;

        res.status(200).json({
            success: true,
            total: allEmails.length,
            totalDiscovered,
            totalStored,
            totalSkipped,
            failedCount,
            emails: allEmails,
            sourceResults
        });
    } catch (error) {
        console.error("Gmail API Error:", error);

        res.status(500).json({
            success: false,
            message: "Failed to synchronize Gmail messages",
            error: error.message
        });
    }
}

// GET /emails (backward-compatible; supports optional ?resourceId=ID)
router.get("/", handleFetchRequest);

// POST /emails/fetch (supports { resourceId } for single source or empty body for Fetch All active sources)
router.post("/fetch", handleFetchRequest);

module.exports = router;
