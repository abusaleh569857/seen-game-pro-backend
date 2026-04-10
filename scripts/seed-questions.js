const db = require("../src/config/db");
const { GoogleGenerativeAI } = require("@google/generative-ai");
const https = require("https");
require("dotenv").config();

const LANGS = ["ar", "en", "fr", "es"];
const LANG_NAMES = { ar: "Arabic", en: "English", fr: "French", es: "Spanish" };

// এপিআই কী এখানে আপডেট করুন (১০ নম্বর লাইন)
const apiKey = "AIzaSyA2_YVYNHWi_A5tQa5oRiHQzKRfjZe6lCQ";

async function manualGeminiFetch(prompt, modelName, key) {
  return new Promise((resolve, reject) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${key}`;
    const data = JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] });
    const options = {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(data),
      },
    };
    const req = https.request(url, options, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => {
        try {
          const parsed = JSON.parse(body);
          if (res.statusCode === 200) resolve(parsed);
          else
            reject(
              new Error(
                `Status ${res.statusCode}: ${parsed.error?.message || body}`,
              ),
            );
        } catch (e) {
          reject(new Error(`Parse error: ${body.substring(0, 100)}`));
        }
      });
    });
    req.on("error", (err) => reject(err));
    req.write(data);
    req.end();
  });
}

async function generateQuestions(prompt) {
  const modelName = "gemini-flash-latest";
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: modelName });

  let attempts = 0;
  while (attempts < 3) {
    try {
      console.log(`   - Attempt ${attempts + 1}: Using ${modelName}...`);
      const result = await model.generateContent(prompt);
      const response = await result.response;
      let text = response
        .text()
        .replace(/```json|```/g, "")
        .trim();
      return JSON.parse(text);
    } catch (err) {
      if (err.message.includes("429")) {
        console.warn(
          `   ⚠️ Quota exceeded. Waiting 30 seconds before retry...`,
        );
        await new Promise((r) => setTimeout(r, 30000));
        attempts++;
        continue;
      }

      // Manual Fallback for same model
      try {
        const manualData = await manualGeminiFetch(prompt, modelName, apiKey);
        if (manualData.candidates) {
          let text = manualData.candidates[0].content.parts[0].text
            .replace(/```json|```/g, "")
            .trim();
          return JSON.parse(text);
        }
      } catch (mErr) {
        if (mErr.message.includes("429")) {
          await new Promise((r) => setTimeout(r, 30000));
          attempts++;
          continue;
        }
      }
      attempts++;
    }
  }
  throw new Error("Failed after 3 attempts");
}

async function seed() {
  console.log("🚀 Starting Quiz Seeding Process...");
  const [categories] = await db.query(
    "SELECT * FROM categories WHERE is_active = TRUE",
  );
  console.log(`📂 Found ${categories.length} categories.`);

  for (const category of categories) {
    for (const lang of LANGS) {
      const [[{ count }]] = await db.query(
        "SELECT COUNT(*) as count FROM questions WHERE category_id = ? AND language = ? AND is_active = TRUE",
        [category.id, lang],
      );

      if (count >= 10) {
        console.log(
          `⏩ Skipping ${category.name_en} (${lang}) - already has ${count} questions.`,
        );
        continue;
      }

      console.log(
        `📝 Generating 10 questions for ${category.name_en} (${lang})...`,
      );
      const catName =
        lang === "ar"
          ? category.name_ar
          : category[`name_${lang}`] || category.name_en;
      const prompt = `Generate 10 trivia MCQs in ${LANG_NAMES[lang]} for category "${catName}". Return ONLY a JSON array: [{"question":"...","options":{"A":"...","B":"...","C":"...","D":"..."},"correct_answer":"A","difficulty":"medium"}]`;

      try {
        const questions = await generateQuestions(prompt);
        if (Array.isArray(questions)) {
          const values = questions.map((q) => [
            category.id,
            lang,
            q.question,
            q.options.A,
            q.options.B,
            q.options.C,
            q.options.D,
            q.correct_answer,
            q.difficulty || "medium",
          ]);
          await db.query(
            `INSERT INTO questions (category_id, language, question_text, option_a, option_b, option_c, option_d, correct_answer, difficulty) VALUES ?`,
            [values],
          );
          console.log(
            `✅ Saved 10 questions for ${category.name_en} (${lang}).`,
          );
        }
      } catch (err) {
        console.error(
          `❌ Failed ${category.name_en} (${lang}): ${err.message}`,
        );
      }

      await new Promise((r) => setTimeout(r, 10000)); // ১০ সেকেন্ড ডিলে
    }
  }
  console.log("✨ Seeding Completed!");
  process.exit();
}

seed();
