require("dotenv").config();

const express = require("express");

const oauth2Client = require("./config/google");
const { loadTokens } = require("./utils/tokenStore");

const authRoutes = require("./routes/auth.routes");
const gmailRoutes = require("./routes/gmail.routes");
const pipelineRoutes = require("./routes/pipeline.routes");
const analyticsRoutes = require("./routes/analytics.routes");

const app = express();

const ALLOWED_ORIGIN = process.env.FRONTEND_ORIGIN || "http://localhost:5173";

app.use((req, res, next) => {
    res.header("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
    res.header("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");

    if (req.method === "OPTIONS") {
        return res.sendStatus(204);
    }

    next();
});

app.use(express.json());

app.use("/auth", authRoutes);
app.use("/emails", gmailRoutes);
app.use("/pipeline", pipelineRoutes);
app.use("/api", analyticsRoutes);

app.get("/", (req, res) => {
    res.send("ResearchPulse Backend is running!");
});

const PORT = process.env.PORT || 3000;

const startServer = async () => {
    try {
        const tokens = await loadTokens();

        if (tokens) {
            oauth2Client.setCredentials(tokens);
            console.log("Saved Gmail credentials loaded.");
        } else {
            console.log("Gmail authentication required.");
        }

        app.listen(PORT, () => {
            console.log(`Server running on http://localhost:${PORT}`);
        });

    } catch (error) {
        console.error("Server initialization failed:", error.message);
        process.exit(1);
    }
};

startServer();