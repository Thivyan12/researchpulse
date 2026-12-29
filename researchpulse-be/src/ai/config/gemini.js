const { GoogleGenAI } = require("@google/genai");

const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY
});

const MODEL = (process.env.GEMINI_MODEL || "gemini-3.8-flash").trim();

const embedderAi = new GoogleGenAI({
    apiKey: process.env.GEMINI_EMBEDDER_KEY
});

const EMBEDDING_MODEL = (
    process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001"
).trim();

const EMBEDDING_DIMENSIONS =
    Number.isInteger(Number(process.env.GEMINI_EMBEDDING_DIMENSIONS)) &&
    Number(process.env.GEMINI_EMBEDDING_DIMENSIONS) > 0
        ? Number(process.env.GEMINI_EMBEDDING_DIMENSIONS)
        : 768;

const labelAnalysisAi = new GoogleGenAI({
    apiKey: process.env.GEMINI_LABEL_KEY
});

const LABEL_ANALYSIS_MODEL = (
    process.env.GEMINI_LABEL_MODEL ||
    process.env.GEMINI_MODEL ||
    "gemini-3.8-flash"
).trim();

const parsedThreshold = Number(process.env.TEMPORARY_LABEL_SIMILARITY_THRESHOLD);
const TEMPORARY_LABEL_SIMILARITY_THRESHOLD =
    process.env.TEMPORARY_LABEL_SIMILARITY_THRESHOLD !== undefined &&
    Number.isFinite(parsedThreshold) &&
    parsedThreshold >= 0 &&
    parsedThreshold <= 1
        ? parsedThreshold
        : 0.75;

module.exports = {
    ai,
    MODEL,
    embedderAi,
    EMBEDDING_MODEL,
    EMBEDDING_DIMENSIONS,
    labelAnalysisAi,
    LABEL_ANALYSIS_MODEL,
    TEMPORARY_LABEL_SIMILARITY_THRESHOLD
};
