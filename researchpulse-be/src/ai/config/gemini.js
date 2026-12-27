const { GoogleGenAI } = require("@google/genai");

const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY
});

const MODEL = (process.env.GEMINI_MODEL || "gemini-3.8-flash").trim();

module.exports = {
    ai,
    MODEL
};