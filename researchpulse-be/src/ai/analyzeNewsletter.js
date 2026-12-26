const fs = require("fs");
const path = require("path");

const { ai, MODEL } = require("./config/gemini");
const researchPulseSchema = require("./config/researchpulse.schema");

const SYSTEM_PROMPT = fs.readFileSync(
    path.join(__dirname, "prompts/researchpulse.system.txt"),
    "utf-8"
);

const analyzeNewsletter = async ({
    message_id,
    available_labels,
    newsletter_content
}) => {

    const input = {
        message_id,
        resource_id,
        available_labels,
        newsletter_section: newsletter_content
    };

    const response = await ai.models.generateContent({
        model: MODEL,

        contents: JSON.stringify(input),

        config: {
            systemInstruction: SYSTEM_PROMPT,

            temperature: 0.2,

            maxOutputTokens: 8192,

            responseMimeType: "application/json",

            responseJsonSchema: researchPulseSchema
        }
    });

    return response.text;
};

module.exports = analyzeNewsletter;