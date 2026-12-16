const { google } = require("googleapis");
const { loadTokens, saveTokens } = require("../utils/tokenStore");

const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
);

// Automatically save refreshed tokens
oauth2Client.on("tokens", async (newTokens) => {
    try {
        const existingTokens = await loadTokens();

        const updatedTokens = {
            ...existingTokens,
            ...newTokens,
            refresh_token:
                newTokens.refresh_token ||
                existingTokens?.refresh_token
        };

        await saveTokens(updatedTokens);

        console.log("Tokens updated successfully.");

    } catch (error) {
        console.error("Token update error:", error.message);
    }
});

module.exports = oauth2Client;