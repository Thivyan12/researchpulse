const fs = require("fs/promises");
const path = require("path");

const TOKEN_PATH = path.join(__dirname, "../../token.json");

const saveTokens = async (tokens) => {
    await fs.writeFile(
        TOKEN_PATH,
        JSON.stringify(tokens, null, 2),
        "utf-8"
    );
};

const loadTokens = async () => {
    try {
        const data = await fs.readFile(TOKEN_PATH, "utf-8");

        // Handle an empty file
        if (!data.trim()) {
            return null;
        }

        return JSON.parse(data);

    } catch (error) {
        if (error.code === "ENOENT") {
            return null;
        }

        throw error;
    }
};

module.exports = {
    saveTokens,
    loadTokens
};