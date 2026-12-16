const express = require("express");
const oauth2Client = require("../config/google");

const { saveTokens, loadTokens } = require("../utils/tokenStore");

const router = express.Router();

const SCOPES = [
    "https://www.googleapis.com/auth/gmail.readonly"
];

// Redirect user to Google authorization page
router.get("/google", (req, res) => {

    const authUrl = oauth2Client.generateAuthUrl({
        access_type: "offline",
        scope: SCOPES,
        prompt: "consent"
    });

    res.redirect(authUrl);
});

// Handle Google's callback
router.get("/google/callback", async (req, res) => {

    try {
        const { code, error } = req.query;

        if (error) {
            return res.status(400).json({
                message: "Google authorization failed",
                error
            });
        }

        if (!code) {
            return res.status(400).json({
                message: "Authorization code missing"
            });
        }

        // Exchange authorization code for tokens
        const { tokens } = await oauth2Client.getToken(code);

        // Preserve an existing refresh token if Google doesn't return one
        const existingTokens = await loadTokens();

        const updatedTokens = {
            ...existingTokens,
            ...tokens,
            refresh_token:
                tokens.refresh_token || existingTokens?.refresh_token
        };

        // Configure OAuth client
        oauth2Client.setCredentials(updatedTokens);

        // Persist tokens
        await saveTokens(updatedTokens);

        res.json({
            message: "Gmail authentication successful!",
            accessTokenReceived: Boolean(updatedTokens.access_token),
            refreshTokenReceived: Boolean(updatedTokens.refresh_token),
            expiryDate: updatedTokens.expiry_date
        });

    } catch (error) {
        console.error("OAuth Error:", error.message);

        res.status(500).json({
            message: "Gmail authentication failed"
        });
    }
});

module.exports = router;