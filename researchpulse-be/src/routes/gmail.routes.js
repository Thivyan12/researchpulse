const express = require("express");
const { google } = require("googleapis");

const oauth2Client = require("../config/google");
const prisma = require("../config/prisma");

const router = express.Router();

const gmail = google.gmail({
    version: "v1",
    auth: oauth2Client
});

// Newsletter sender configuration
const NEWSLETTER_SENDERS = [
    "hi@mail.theresanaiforthat.com",
    "marktechpost-newsletter@mail.beehiiv.com"
];


// Decode Base64URL email body
function decodeBody(data) {
    return Buffer.from(data, "base64url").toString("utf-8");
}


// Extract plain-text email content recursively
function extractEmailBody(payload) {

    if (!payload) return "";

    if (
        payload.mimeType === "text/plain" &&
        payload.body?.data
    ) {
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


// GET /emails
router.get("/", async (req, res) => {

    try {

        const results = [];

        // Process each newsletter sender separately
        for (const sender of NEWSLETTER_SENDERS) {

            console.log(`\nSyncing emails from: ${sender}`);

            // Capture synchronization start time for this resource
            const syncStartedAt = new Date();

            // 1. Find resource using sender email
            const resource = await prisma.resource.findUnique({
                where: {
                    sourceEmail: sender
                }
            });

            if (!resource) {

                throw new Error(
                    `Resource not found for sender: ${sender}`
                );
            }

            const resourceId = resource.id;

            console.log("Resource:", resource.name);
            console.log("Resource ID:", resourceId);


            // 2. Retrieve synchronization state using resourceId
            const syncState = await prisma.emailSyncState.findUnique({
                where: {
                    resourceId: resourceId
                }
            });

            if (!syncState?.lastFetchedAt) {

                throw new Error(
                    `No previous sync timestamp found for resource: ${resource.name}`
                );
            }

            const lastFetchedAt = syncState.lastFetchedAt;

            console.log("Last fetched:", lastFetchedAt);


            // 3. Create a 24-hour overlap window
            const searchFrom = new Date(
                lastFetchedAt.getTime() - 24 * 60 * 60 * 1000
            );

            const query =
                `in:anywhere from:${sender} after:${getGmailDate(searchFrom)}`;

            console.log("Gmail query:", query);


            // 4. Initialize pagination and counters
            let pageToken = undefined;

            let storedCount = 0;
            let skippedCount = 0;


            do {

                const response = await gmail.users.messages.list({

                    userId: "me",

                    maxResults: 100,

                    q: query,

                    pageToken

                });

                const messages = response.data.messages || [];

                console.log(
                    "Messages found in page:",
                    messages.length
                );


                // 5. Retrieve complete email details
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


                    // 6. Filter using exact timestamp
                    if (
                        emailTimestamp <= lastFetchedAt.getTime() ||
                        emailTimestamp > syncStartedAt.getTime()
                    ) {

                        skippedCount++;

                        continue;
                    }


                    // 7. Check duplicate message ID
                    const existingEmail = await prisma.sourceContent.findUnique({

                        where: {
                            messageId: email.id
                        }

                    });

                    if (existingEmail) {

                        skippedCount++;

                        continue;
                    }


                    // 8. Extract email headers
                    const headers = email.payload?.headers || [];

                    const getHeader = (name) => {

                        const header = headers.find(
                            h => h.name.toLowerCase() === name.toLowerCase()
                        );

                        return header ? header.value : null;
                    };


                    // 9. Extract email body
                    const body = extractEmailBody(email.payload);


                    // 10. Store email with resourceId
                    const content = await prisma.sourceContent.create({

                        data: {

                            messageId: email.id,

                            content: body || email.snippet || "",

                            resourceId: resourceId

                        }

                    });

                    storedCount++;


                    results.push({

                        id: email.id,

                        sender: getHeader("From"),

                        subject: getHeader("Subject"),

                        date: getHeader("Date"),

                        internalDate: emailTimestamp,

                        resourceId: resourceId,

                        resourceName: resource.name,

                        content: content.content

                    });


                    console.log(
                        `Stored: ${getHeader("Subject")}`
                    );

                }


                // Retrieve next page
                pageToken = response.data.nextPageToken;

            } while (pageToken);


            // 11. Update synchronization timestamp
            // Only update after all pages have been processed successfully.
            await prisma.emailSyncState.update({

                where: {
                    resourceId: resourceId
                },

                data: {
                    lastFetchedAt: syncStartedAt
                }

            });


            console.log("--------------------------------");

            console.log("Resource:", resource.name);

            console.log("Resource ID:", resourceId);

            console.log("Stored:", storedCount);

            console.log("Skipped:", skippedCount);

            console.log("Updated timestamp:", syncStartedAt);

            console.log("--------------------------------");

        }


        // 12. Return response
        res.status(200).json({

            success: true,

            total: results.length,

            emails: results

        });


    } catch (error) {

        console.error("Gmail API Error:", error);

        res.status(500).json({

            success: false,

            message: "Failed to synchronize Gmail messages",

            error: error.message

        });

    }

});


module.exports = router;