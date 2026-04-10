const db = require("../config/db");

function parseCorrectAnswers(payload) {
  if (!payload) {
    return {};
  }

  if (typeof payload === "object") {
    return payload;
  }

  if (typeof payload === "string") {
    return JSON.parse(payload);
  }

  return {};
}

exports.startQuiz = async (req, res, next) => {
  try {
    const { categoryId, lang = "ar" } = req.query;
    if (!categoryId)
      return res
        .status(400)
        .json({ success: false, message: "categoryId is required" });

    const [questions] = await db.query(
      `SELECT id, question_text, option_a, option_b, option_c, option_d, correct_answer
       FROM questions
       WHERE category_id = ? AND language = ? AND is_active = TRUE
       ORDER BY RAND()
       LIMIT 10`,
      [categoryId, lang],
    );

    if (questions.length < 5)
      return res
        .status(404)
        .json({
          success: false,
          message:
            "Not enough questions for this category and language. Please generate more.",
        });

    const correctAnswers = {};
    questions.forEach((q) => {
      correctAnswers[q.id] = q.correct_answer;
    });

    const [session] = await db.query(
      "INSERT INTO game_sessions (user_id, category_id, language, total_questions, correct_answers_json) VALUES (?, ?, ?, ?, ?)",
      [
        req.user.id,
        categoryId,
        lang,
        questions.length,
        JSON.stringify(correctAnswers),
      ],
    );

    const safeQuestions = questions.map((q) => ({
      id: q.id,
      questionText: q.question_text,
      options: { A: q.option_a, B: q.option_b, C: q.option_c, D: q.option_d },
    }));

    res.json({
      success: true,
      sessionId: session.insertId,
      questions: safeQuestions,
    });
  } catch (err) {
    next(err);
  }
};

exports.submitQuiz = async (req, res, next) => {
  try {
    const { sessionId, answers } = req.body;
    if (!sessionId || !Array.isArray(answers))
      return res
        .status(400)
        .json({
          success: false,
          message: "sessionId and answers array required",
        });

    const [sessions] = await db.query(
      "SELECT * FROM game_sessions WHERE id = ? AND user_id = ? AND completed_at IS NULL",
      [sessionId, req.user.id],
    );
    if (sessions.length === 0)
      return res
        .status(404)
        .json({
          success: false,
          message: "Session not found or already completed",
        });

    const session = sessions[0];
    const correctAnswers = parseCorrectAnswers(session.correct_answers_json);

    let score = 0;
    const results = answers.map((ans) => {
      const correct = correctAnswers[ans.questionId];
      const isCorrect = ans.selected === correct;
      if (isCorrect) score++;
      return {
        questionId: ans.questionId,
        selected: ans.selected,
        correct,
        isCorrect,
      };
    });

    const earnedPoints = score * 10;

    await db.query(
      "UPDATE game_sessions SET score = ?, completed_at = NOW() WHERE id = ?",
      [score, sessionId],
    );
    await db.query("UPDATE users SET points = points + ? WHERE id = ?", [
      earnedPoints,
      req.user.id,
    ]);

    res.json({
      success: true,
      score,
      total: answers.length,
      earnedPoints,
      results,
    });
  } catch (err) {
    next(err);
  }
};

exports.checkAnswer = async (req, res, next) => {
  try {
    const { sessionId, questionId, selected } = req.body;

    if (!sessionId || !questionId || !selected) {
      return res.status(400).json({
        success: false,
        message: "sessionId, questionId and selected are required",
      });
    }

    const [sessions] = await db.query(
      "SELECT * FROM game_sessions WHERE id = ? AND user_id = ? AND completed_at IS NULL",
      [sessionId, req.user.id],
    );

    if (sessions.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Session not found or already completed",
      });
    }

    const session = sessions[0];
    const correctAnswers = parseCorrectAnswers(session.correct_answers_json);
    const normalizedSelected = String(selected).toUpperCase();
    const correct = correctAnswers[String(questionId)];

    if (!correct) {
      return res.status(404).json({
        success: false,
        message: "Question not found in this session",
      });
    }

    const isCorrect = normalizedSelected === correct;

    res.json({
      success: true,
      questionId: Number(questionId),
      selected: normalizedSelected,
      correct,
      isCorrect,
    });
  } catch (err) {
    next(err);
  }
};

exports.getHistory = async (req, res, next) => {
  try {
    const [rows] = await db.query(
      `SELECT gs.id, gs.score, gs.total_questions, gs.created_at,
              c.name_en, c.name_ar, c.icon
       FROM game_sessions gs
       JOIN categories c ON gs.category_id = c.id
       WHERE gs.user_id = ? AND gs.completed_at IS NOT NULL
       ORDER BY gs.created_at DESC
       LIMIT 20`,
      [req.user.id],
    );
    res.json({ success: true, history: rows });
  } catch (err) {
    next(err);
  }
};
