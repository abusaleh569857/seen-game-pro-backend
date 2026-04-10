const db = require("../config/db");
const { GoogleGenerativeAI } = require("@google/generative-ai");

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

const SUPPORTED_LANGUAGES = ["ar", "en", "fr", "es"];
const LANG_NAMES = { ar: "Arabic", en: "English", fr: "French", es: "Spanish" };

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
    const safeCount = Math.min(parseInt(count), 20);

    const prompt = `You are a professional quiz master. Generate exactly ${safeCount} unique trivia questions in ${LANG_NAMES[language]} for the category: "${catName}".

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
1. All text must be written in ${LANG_NAMES[language]} language only.
2. Questions must be factually accurate and suitable for all ages.
3. Culturally appropriate for Arabic and Islamic regions.
4. NEVER include any content, references, or names related to Israel, Iran, Hebrew language, or Persian culture.
5. Each question must have exactly 4 options labeled A, B, C, D.
6. correct_answer must be exactly one of: A, B, C, or D.
7. Make sure all 4 options are plausible, not obviously wrong.`;

    const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });
    const geminiResult = await model.generateContent(prompt);
    const geminiResponse = await geminiResult.response;

    let content = geminiResponse.text().trim();
    content = content
      .replace(/```json\n?/g, "")
      .replace(/```\n?/g, "")
      .trim();

    let questions;
    try {
      questions = JSON.parse(content);
    } catch {
      return res
        .status(500)
        .json({
          success: false,
          message: "AI returned invalid JSON. Try again.",
        });
    }

    if (!Array.isArray(questions) || questions.length === 0)
      return res
        .status(500)
        .json({ success: false, message: "AI returned empty or invalid data" });

    const values = questions.map((q) => [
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

    await db.query(
      `INSERT INTO questions (category_id, language, question_text, option_a, option_b, option_c, option_d, correct_answer, difficulty)
       VALUES ?`,
      [values],
    );

    res.json({
      success: true,
      generated: questions.length,
      message: `${questions.length} questions saved successfully`,
    });
  } catch (err) {
    next(err);
  }
};

exports.getAllQuestions = async (req, res, next) => {
  try {
    const { categoryId, language, page = 1, limit = 20 } = req.query;
    const offset = (page - 1) * limit;
    let query =
      "SELECT q.*, c.name_en as category_name FROM questions q JOIN categories c ON q.category_id = c.id WHERE 1=1";
    const params = [];
    if (categoryId) {
      query += " AND q.category_id = ?";
      params.push(categoryId);
    }
    if (language) {
      query += " AND q.language = ?";
      params.push(language);
    }
    query += " ORDER BY q.created_at DESC LIMIT ? OFFSET ?";
    params.push(parseInt(limit), offset);

    const [rows] = await db.query(query, params);
    const [[{ total }]] = await db.query(
      "SELECT COUNT(*) as total FROM questions WHERE is_active = TRUE",
    );
    res.json({ success: true, questions: rows, total, page: parseInt(page) });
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
