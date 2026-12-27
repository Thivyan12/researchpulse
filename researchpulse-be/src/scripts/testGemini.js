require("dotenv").config();

const analyzeNewsletter = require("../ai/analyzeNewsletter");

const test = async () => {
    try {
        const result = await analyzeNewsletter({
            message_id: "TEST_001",
            resource_id: 1,

            available_labels: [
                {
                    label_id: 1,
                    label_name: "Large Language Model Optimization",
                    label_description:
                        "Techniques for improving the computational efficiency and performance of large language models."
                }
            ],

            newsletter_content: `
                A research team has developed a new technique
                that reduces the inference time of large language
                models while maintaining output quality.
            `
        });

        console.log("Gemini Response:");
        console.log(result);

    } catch (error) {
        console.error("Gemini Error:", error);
    }
};

test();