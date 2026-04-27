const db = require("../config/db");
const OpenAI = require("openai");

let openaiClient = null;

const SUPPORTED_LANGUAGES = ["ar", "en", "fr", "es"];
const LANG_NAMES = { ar: "Arabic", en: "English", fr: "French", es: "Spanish" };
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";

function getOpenAIClient() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;

  if (!openaiClient) {
    openaiClient = new OpenAI({ apiKey });
  }
  return openaiClient;
}

function normalizeGeneratedQuestions(rawQuestions) {
  if (!Array.isArray(rawQuestions)) return [];

  return rawQuestions
    .map((q) => {
      const options = q?.options || {};
      const correctAnswer = String(q?.correct_answer || "").trim().toUpperCase();
      const difficultyRaw = String(q?.difficulty || "medium").toLowerCase();
      const difficulty =
        difficultyRaw === "easy" || difficultyRaw === "hard" ? difficultyRaw : "medium";

      if (
        !q ||
        typeof q.question !== "string" ||
        !options.A ||
        !options.B ||
        !options.C ||
        !options.D ||
        !["A", "B", "C", "D"].includes(correctAnswer)
      ) {
        return null;
      }

      return {
        question: q.question.trim(),
        options: {
          A: String(options.A).trim(),
          B: String(options.B).trim(),
          C: String(options.C).trim(),
          D: String(options.D).trim(),
        },
        correct_answer: correctAnswer,
        difficulty,
      };
    })
    .filter(Boolean);
}

function normalizeQuestionKey(text) {
  return String(text || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildGenerationPrompt({ count, languageName, categoryName }) {
  return `You are a professional quiz master. Generate exactly ${count} unique trivia questions in ${languageName} for the category: "${categoryName}".

Return ONLY a valid JSON array with no extra text, no markdown, no explanation:
[
  {
    "question": "question text here",
    "options": { "A": "option1", "B": "option2", "C": "option3", "D": "option4" },
    "correct_answer": "A",
    "difficulty": "medium"
  }
]

STRICT RULES:
1. All text must be written in ${languageName} language only.
2. Questions must be factually accurate and suitable for all ages.
3. Culturally appropriate for Arabic and Islamic regions.
4. NEVER include any content, references, or names related to Israel, Iran, Hebrew language, or Persian culture.
5. Each question must have exactly 4 options labeled A, B, C, D.
6. correct_answer must be exactly one of: A, B, C, or D.
7. Make sure all 4 options are plausible, not obviously wrong.`;
}

async function generateQuestionsBatch({ client, model, prompt }) {
  const aiResponse = await client.responses.create({
    model,
    input: prompt,
    temperature: 0.7,
  });

  let content = String(aiResponse.output_text || "").trim();
  content = content
    .replace(/```json\n?/g, "")
    .replace(/```\n?/g, "")
    .trim();

  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    return { questions: [], invalidCount: 0, parseFailed: true };
  }

  const normalized = normalizeGeneratedQuestions(parsed);
  const rawCount = Array.isArray(parsed) ? parsed.length : 0;
  return {
    questions: normalized,
    invalidCount: Math.max(0, rawCount - normalized.length),
    parseFailed: false,
  };
}

exports.getCategories = async (req, res, next) => {
  try {
    const [rows] = await db.query(
      "SELECT * FROM categories WHERE is_active = TRUE ORDER BY id",
    );
    res.json({ success: true, categories: rows });
  } catch (err) {
    next(err);
  }
};

exports.generateQuestions = async (req, res, next) => {
  try {
    const { categoryId, language, count = 10 } = req.body;
    if (!categoryId || !language)
      return res
        .status(400)
        .json({ success: false, message: "categoryId and language required" });
    if (!SUPPORTED_LANGUAGES.includes(language))
      return res
        .status(400)
        .json({ success: false, message: "Unsupported language" });

    const [cats] = await db.query("SELECT * FROM categories WHERE id = ?", [
      categoryId,
    ]);
    if (cats.length === 0)
      return res
        .status(404)
        .json({ success: false, message: "Category not found" });

    const category = cats[0];
    const catName =
      language === "ar"
        ? category.name_ar
        : category[`name_${language}`] || category.name_en;
    const parsedCount = Number.parseInt(count, 10);
    const safeCount = Number.isFinite(parsedCount)
      ? Math.max(1, Math.min(parsedCount, 20))
      : 10;
    const client = getOpenAIClient();
    if (!client) {
      return res.status(500).json({
        success: false,
        message: "OPENAI_API_KEY is missing in environment variables",
      });
    }

    const [existingRows] = await db.query(
      "SELECT question_text FROM questions WHERE category_id = ? AND language = ? AND is_active = TRUE",
      [categoryId, language],
    );

    const existingQuestionKeys = new Set(
      existingRows.map((row) => normalizeQuestionKey(row.question_text)).filter(Boolean),
    );
    const selectedUniqueKeys = new Set();
    const uniqueQuestions = [];
    let duplicateSkipped = 0;
    let invalidSkipped = 0;
    let parseFailureCount = 0;
    let attempts = 0;
    const MAX_ATTEMPTS = 5;

    while (uniqueQuestions.length < safeCount && attempts < MAX_ATTEMPTS) {
      attempts += 1;
      const remaining = safeCount - uniqueQuestions.length;
      const prompt = buildGenerationPrompt({
        count: Math.min(remaining, 20),
        languageName: LANG_NAMES[language],
        categoryName: catName,
      });

      const { questions, invalidCount, parseFailed } = await generateQuestionsBatch({
        client,
        model: OPENAI_MODEL,
        prompt,
      });

      invalidSkipped += invalidCount;
      if (parseFailed) {
        parseFailureCount += 1;
        continue;
      }

      for (const q of questions) {
        const key = normalizeQuestionKey(q.question);
        if (!key) {
          invalidSkipped += 1;
          continue;
        }
        if (existingQuestionKeys.has(key) || selectedUniqueKeys.has(key)) {
          duplicateSkipped += 1;
          continue;
        }

        selectedUniqueKeys.add(key);
        uniqueQuestions.push(q);
        if (uniqueQuestions.length >= safeCount) break;
      }
    }

    if (uniqueQuestions.length === 0) {
      return res.json({
        success: true,
        generated: 0,
        requested: safeCount,
        duplicateSkipped,
        invalidSkipped,
        attempts,
        message: "No new unique questions generated. Please try again.",
      });
    }

    const values = uniqueQuestions.map((q) => [
      categoryId,
      language,
      q.question,
      q.options.A,
      q.options.B,
      q.options.C,
      q.options.D,
      q.correct_answer,
      q.difficulty || "medium",
    ]);

    const [insertResult] = await db.query(
      `INSERT INTO questions (category_id, language, question_text, option_a, option_b, option_c, option_d, correct_answer, difficulty)
       VALUES ?`,
      [values],
    );
    const firstInsertedId = Number(insertResult?.insertId || 0);
    const insertedCount = Number(insertResult?.affectedRows || 0);
    const generatedQuestionIds =
      firstInsertedId > 0 && insertedCount > 0
        ? Array.from({ length: insertedCount }, (_, index) => firstInsertedId + index)
        : [];

    const refillUsed = attempts > 1;
    const fullyRefilled = uniqueQuestions.length === safeCount;
    const details = [];

    if (duplicateSkipped > 0) {
      details.push(`${duplicateSkipped} duplicate skipped`);
    }
    if (invalidSkipped > 0) {
      details.push(`${invalidSkipped} invalid skipped`);
    }
    if (refillUsed) {
      details.push(`auto-refill used (${attempts} attempts)`);
    }
    if (parseFailureCount > 0) {
      details.push(`${parseFailureCount} parse retries`);
    }

    const summarySuffix = details.length ? ` (${details.join(", ")})` : "";
    const refillNote = fullyRefilled
      ? ""
      : ` Requested ${safeCount}, saved ${uniqueQuestions.length}.`;

    res.json({
      success: true,
      requested: safeCount,
      generated: uniqueQuestions.length,
      duplicateSkipped,
      invalidSkipped,
      attempts,
      refillUsed,
      fullyRefilled,
      generatedQuestionIds,
      message: `${uniqueQuestions.length} questions saved successfully${summarySuffix}.${refillNote}`,
    });
  } catch (err) {
    next(err);
  }
};

exports.getQuestionsByIds = async (req, res, next) => {
  try {
    const rawIds = String(req.query.ids || "");
    const ids = rawIds
      .split(",")
      .map((id) => Number.parseInt(id, 10))
      .filter((id) => Number.isInteger(id) && id > 0);

    if (ids.length === 0) {
      return res.json({ success: true, questions: [] });
    }

    const [rows] = await db.query(
      `SELECT q.*, c.name_en as category_name
       FROM questions q
       JOIN categories c ON q.category_id = c.id
       WHERE q.is_active = TRUE AND q.id IN (?)
       ORDER BY q.id DESC`,
      [ids],
    );

    res.json({ success: true, questions: rows });
  } catch (err) {
    next(err);
  }
};

exports.getAllQuestions = async (req, res, next) => {
  try {
    const { categoryId, language, page = 1, limit = 20 } = req.query;
    const parsedPage = Number.parseInt(page, 10) || 1;
    const parsedLimit = Math.max(1, Math.min(Number.parseInt(limit, 10) || 20, 500));
    const offset = (parsedPage - 1) * parsedLimit;
    let query =
      "SELECT q.*, c.name_en as category_name FROM questions q JOIN categories c ON q.category_id = c.id WHERE q.is_active = TRUE";
    let totalQuery = "SELECT COUNT(*) as total FROM questions q WHERE q.is_active = TRUE";
    const params = [];
    const totalParams = [];
    if (categoryId) {
      query += " AND q.category_id = ?";
      totalQuery += " AND q.category_id = ?";
      params.push(categoryId);
      totalParams.push(categoryId);
    }
    if (language) {
      query += " AND q.language = ?";
      totalQuery += " AND q.language = ?";
      params.push(language);
      totalParams.push(language);
    }
    query += " ORDER BY q.created_at DESC LIMIT ? OFFSET ?";
    params.push(parsedLimit, offset);

    const [rows] = await db.query(query, params);
    const [[{ total }]] = await db.query(totalQuery, totalParams);
    res.json({ success: true, questions: rows, total, page: parsedPage });
  } catch (err) {
    next(err);
  }
};

exports.updateQuestion = async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      question_text,
      option_a,
      option_b,
      option_c,
      option_d,
      correct_answer,
      difficulty,
    } = req.body;
    await db.query(
      "UPDATE questions SET question_text=?, option_a=?, option_b=?, option_c=?, option_d=?, correct_answer=?, difficulty=? WHERE id=?",
      [
        question_text,
        option_a,
        option_b,
        option_c,
        option_d,
        correct_answer,
        difficulty,
        id,
      ],
    );
    res.json({ success: true, message: "Question updated" });
  } catch (err) {
    next(err);
  }
};

exports.deleteQuestion = async (req, res, next) => {
  try {
    await db.query("UPDATE questions SET is_active = FALSE WHERE id = ?", [
      req.params.id,
    ]);
    res.json({ success: true, message: "Question deleted" });
  } catch (err) {
    next(err);
  }
};
