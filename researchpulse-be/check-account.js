require("dotenv").config();

const { google } = require("googleapis");
const oauth2Client = require("./src/config/google");
const { loadTokens } = require("./src/utils/tokenStore");

async function checkAccount() {
    try {
        const tokens = await loadTokens();

        if (!tokens) {
            console.log("No saved tokens found.");
            return;
        }

        oauth2Client.setCredentials(tokens);

        const gmail = google.gmail({
            version: "v1",
            auth: oauth2Client
        });

        const response = await gmail.users.getProfile({
            userId: "me"
        });

        console.log("Connected Gmail account:", response.data.emailAddress);

    } catch (error) {
        console.error("Error:", error.message);
    }
}

checkAccount();