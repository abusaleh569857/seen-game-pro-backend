const { GoogleGenerativeAI } = require("@google/generative-ai");
// আপনার নতুন API কী
const apiKey = "AIzaSyACuXOA7kec-a0XmfNpCkELxF8Z6Y23Pw8";
const genAI = new GoogleGenerativeAI(apiKey);

async function diagnose() {
  const models = [
    "gemini-1.5-flash",
    "gemini-1.5-pro",
    "gemini-1.0-pro",
    "gemini-pro",
  ];
  console.log("🔍 Diagnosing Gemini API...");

  for (const m of models) {
    try {
      console.log(`\nTesting Model: ${m}...`);
      const model = genAI.getGenerativeModel({ model: m });
      const result = await model.generateContent(
        "Hello, respond with ONLY the word SUCCESS.",
      );
      console.log(
        `✅ ${m} is WORKING! Response: ${result.response.text().trim()}`,
      );
    } catch (err) {
      console.log(`❌ ${m} FAILED: ${err.message}`);
    }
  }
}

diagnose();
