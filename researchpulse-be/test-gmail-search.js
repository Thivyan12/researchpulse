require("dotenv").config();

const { google } = require("googleapis");
const oauth2Client = require("./src/config/google");
const { loadTokens } = require("./src/utils/tokenStore");

async function testSearch() {
    try {
        // Load saved Gmail credentials
        const tokens = await loadTokens();

        if (!tokens) {
            throw new Error("No saved Gmail credentials found.");
        }

        oauth2Client.setCredentials(tokens);

        console.log("Gmail credentials loaded successfully.");

        const gmail = google.gmail({
            version: "v1",
            auth: oauth2Client
        });

        const queries = [
            "from:theresanaiforthat.com",
            "from:marktechpost-newsletter@mail.beehiiv.com"
        ];

        for (const query of queries) {
            console.log("\nTesting query:", query);

            const response = await gmail.users.messages.list({
                userId: "me",
                q: query,
                maxResults: 10
            });

            const messages = response.data.messages || [];

            console.log("Result count:", response.data.resultSizeEstimate);

            for (const message of messages) {
                const details = await gmail.users.messages.get({
                    userId: "me",
                    id: message.id,
                    format: "metadata",
                    metadataHeaders: ["From", "Subject", "Date"]
                });

                const headers = details.data.payload.headers;

                console.log({
                    from: headers.find(h => h.name === "From")?.value,
                    subject: headers.find(h => h.name === "Subject")?.value,
                    date: headers.find(h => h.name === "Date")?.value
                });
            }
        }

    } catch (error) {
        console.error("Error:", error.message);
    }
}

testSearch();