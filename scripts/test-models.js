const { GoogleGenerativeAI } = require("@google/generative-ai");
require("dotenv").config();

async function list() {
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  try {
    const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });
    console.log("Attempting to generate a simple test...");
    const result = await model.generateContent("Say hello");
    console.log("Success:", result.response.text());
  } catch (err) {
    console.error("Error for gemini-1.5-flash:", err.message);
    
    console.log("\nAttempting to list models...");
    // Note: listModels requires a specific API endpoint or different SDK usage sometimes.
    // In newer SDKs, it might be different. Let's try listing if possible.
  }
}

list();
