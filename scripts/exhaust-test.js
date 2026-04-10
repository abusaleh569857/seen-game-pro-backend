const { GoogleGenerativeAI } = require("@google/generative-ai");
require("dotenv").config();

async function test() {
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  const models = ["gemini-1.5-flash", "gemini-1.5-pro", "gemini-1.0-pro", "gemini-pro"];
  
  for (const m of models) {
    try {
      console.log(`Testing ${m}...`);
      const model = genAI.getGenerativeModel({ model: m });
      const result = await model.generateContent("Say hi");
      console.log(`✅ ${m} works! Response: ${result.response.text()}`);
      return;
    } catch (err) {
      console.log(`❌ ${m} failed: ${err.message}`);
    }
  }
  console.log("None of the models worked. Please check if 'Generative Language API' is enabled in your Google Cloud Console for this API Key.");
}

test();
