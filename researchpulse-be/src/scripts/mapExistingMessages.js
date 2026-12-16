require("dotenv").config();

const { google } = require("googleapis");
const fs = require("fs/promises");
const path = require("path");

const prisma = require("../config/prisma");

const TOKEN_PATH = path.join(__dirname, "../../token.json");

// Keep true for the first run.
// Change to false after verifying the sender mappings.
const DRY_RUN = false;

async function initializeGmail() {
    const oauth2Client = new google.auth.OAuth2(
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_CLIENT_SECRET,
        process.env.GOOGLE_REDIRECT_URI
    );

    const tokenData = await fs.readFile(TOKEN_PATH, "utf-8");

    const tokens = JSON.parse(tokenData);

    oauth2Client.setCredentials(tokens);

    return google.gmail({
        version: "v1",
        auth: oauth2Client
    });
}

function extractEmail(fromHeader) {
    const match = fromHeader?.match(/<([^>]+)>/);

    return match
        ? match[1].trim().toLowerCase()
        : fromHeader?.trim().toLowerCase();
}

async function getSenderEmail(gmail, messageId) {
    const response = await gmail.users.messages.get({
        userId: "me",
        id: messageId,
        format: "metadata",
        metadataHeaders: ["From"]
    });

    const headers = response.data.payload.headers || [];

    const fromHeader = headers.find(
        header => header.name.toLowerCase() === "from"
    )?.value;

    if (!fromHeader) {
        throw new Error("Sender information not found");
    }

    return extractEmail(fromHeader);
}

async function mapExistingMessages() {
    try {
        const gmail = await initializeGmail();

        // Fetch existing messages that haven't been mapped.
        const messages = await prisma.sourceContent.findMany({
            where: {
                resourceId: null
            },
            select: {
                id: true,
                messageId: true
            },
            orderBy: {
                id: "asc"
            }
        });

        console.log(`Found ${messages.length} unmapped messages.\n`);

        for (const message of messages) {
            try {
                // Retrieve sender from Gmail.
                const senderEmail = await getSenderEmail(
                    gmail,
                    message.messageId
                );

                // Find corresponding resource.
                const resource = await prisma.resource.findUnique({
                    where: {
                        sourceEmail: senderEmail
                    }
                });

                if (!resource) {
                    console.log(
                        `UNMATCHED | Message: ${message.messageId} | Sender: ${senderEmail}`
                    );
                    continue;
                }

                console.log(
                    `${DRY_RUN ? "DRY RUN" : "MAPPED"} | ` +
                    `Message: ${message.messageId} | ` +
                    `Sender: ${senderEmail} | ` +
                    `Resource: ${resource.name} (${resource.id})`
                );

                // Update database only when DRY_RUN is false.
                if (!DRY_RUN) {
                    await prisma.sourceContent.update({
                        where: {
                            id: message.id
                        },
                        data: {
                            resourceId: resource.id
                        }
                    });
                }

            } catch (error) {
                console.error(
                    `FAILED | Message: ${message.messageId} | ${error.message}`
                );
            }
        }

        console.log("\nMessage mapping process completed.");

    } catch (error) {
        console.error("Migration error:", error);
    } finally {
        await prisma.$disconnect();
    }
}

mapExistingMessages();