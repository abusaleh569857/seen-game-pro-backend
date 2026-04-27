const db = require("../config/db");
const QUIZ_QUESTION_COUNT = 10;

async function fetchUnseenQuestions({ userId, categoryId, lang, limit }) {
  const [rows] = await db.query(
    `SELECT q.id, q.question_text, q.option_a, q.option_b, q.option_c, q.option_d, q.correct_answer
     FROM questions q
     WHERE q.category_id = ? AND q.language = ? AND q.is_active = TRUE
       AND NOT EXISTS (
         SELECT 1
         FROM user_question_history uqh
         WHERE uqh.user_id = ? AND uqh.question_id = q.id
       )
     ORDER BY RAND()
     LIMIT ?`,
    [categoryId, lang, userId, limit],
  );
  return rows;
}

async function fetchSeenFallbackQuestions({ userId, categoryId, lang, limit, excludeIds }) {
  if (limit <= 0) return [];

  const params = [userId, categoryId, lang];
  const notInClause = Array.isArray(excludeIds) && excludeIds.length
    ? `AND q.id NOT IN (${excludeIds.map(() => "?").join(",")})`
    : "";
  if (notInClause) {
    params.push(...excludeIds);
  }
  params.push(limit);

  const [rows] = await db.query(
    `SELECT q.id, q.question_text, q.option_a, q.option_b, q.option_c, q.option_d, q.correct_answer
     FROM user_question_history uqh
     JOIN questions q ON q.id = uqh.question_id
     WHERE uqh.user_id = ? AND q.category_id = ? AND q.language = ? AND q.is_active = TRUE
       ${notInClause}
     ORDER BY uqh.last_seen_at ASC, RAND()
     LIMIT ?`,
    params,
  );
  return rows;
}

async function upsertUserQuestionHistory({ userId, categoryId, lang, questionIds }) {
  if (!Array.isArray(questionIds) || questionIds.length === 0) return;

  const values = questionIds.map((questionId) => [userId, questionId, categoryId, lang]);
  await db.query(
    `INSERT INTO user_question_history (user_id, question_id, category_id, language)
     VALUES ?
     ON DUPLICATE KEY UPDATE
       category_id = VALUES(category_id),
       language = VALUES(language),
       times_seen = times_seen + 1,
       last_seen_at = NOW()`,
    [values],
  );
}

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

    const userId = req.user.id;
    const unseenQuestions = await fetchUnseenQuestions({
      userId,
      categoryId,
      lang,
      limit: QUIZ_QUESTION_COUNT,
    });
    const unseenIds = unseenQuestions.map((item) => Number(item.id));
    const remaining = Math.max(0, QUIZ_QUESTION_COUNT - unseenQuestions.length);
    const fallbackQuestions = await fetchSeenFallbackQuestions({
      userId,
      categoryId,
      lang,
      limit: remaining,
      excludeIds: unseenIds,
    });
    const questions = [...unseenQuestions, ...fallbackQuestions];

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

    await upsertUserQuestionHistory({
      userId,
      categoryId,
      lang,
      questionIds: questions.map((q) => Number(q.id)),
    });

    const [session] = await db.query(
      "INSERT INTO game_sessions (user_id, category_id, language, total_questions, correct_answers_json) VALUES (?, ?, ?, ?, ?)",
      [
        userId,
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
      fallbackUsed: fallbackQuestions.length > 0,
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
    let currentStreak = 0;
    let maxStreak = 0;

    const results = answers.map((ans) => {
      const correct = correctAnswers[ans.questionId];
      const isCorrect = String(ans.selected).toUpperCase() === String(correct).toUpperCase();
      
      if (isCorrect) {
        score++;
        currentStreak++;
        if (currentStreak > maxStreak) maxStreak = currentStreak;
      } else {
        currentStreak = 0;
      }

      return {
        questionId: ans.questionId,
        selected: ans.selected,
        correct,
        isCorrect,
      };
    });

    const totalCount = answers.length || 1;
    const accuracy = (score / totalCount) * 100;
    const earnedPoints = score * 10;

    await db.query(
      "UPDATE game_sessions SET score = ?, best_streak = ?, accuracy = ?, completed_at = NOW() WHERE id = ?",
      [score, maxStreak, accuracy, sessionId],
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
      bestStreak: maxStreak,
      accuracy: accuracy.toFixed(2)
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
      `SELECT gs.id, gs.score, gs.total_questions, gs.created_at, gs.best_streak, gs.accuracy,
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

exports.getUserStats = async (req, res, next) => {
  try {
    const userId = req.user.id;

    const computeDayStreak = (isoDates) => {
      if (!Array.isArray(isoDates) || isoDates.length === 0) return 0;

      // Normalize to YYYY-MM-DD strings in descending order (most recent first).
      const dates = isoDates
        .map((d) => (d ? String(d).slice(0, 10) : ""))
        .filter(Boolean);
      if (dates.length === 0) return 0;

      const toDayNum = (yyyyMmDd) => {
        const [y, m, d] = yyyyMmDd.split("-").map((n) => Number(n));
        // Use UTC midnight to avoid DST surprises.
        return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
      };

      const today = new Date();
      const todayKey = today.toISOString().slice(0, 10);
      const todayNum = toDayNum(todayKey);

      const lastPlayedNum = toDayNum(dates[0]);
      // If last play is older than yesterday, streak is 0.
      if (lastPlayedNum < todayNum - 1) return 0;

      // Start counting from last played day (today or yesterday).
      let streak = 1;
      let prevNum = lastPlayedNum;
      for (let i = 1; i < dates.length; i += 1) {
        const n = toDayNum(dates[i]);
        if (n === prevNum - 1) {
          streak += 1;
          prevNum = n;
        } else if (n === prevNum) {
          // Same day duplicate (shouldn't happen due to GROUP BY) but safe.
          continue;
        } else {
          break;
        }
      }

      return streak;
    };

    // 1. Get total points + global rank (MySQL 5.7/8 compatible, no window function)
    // Note: `RANK` is reserved in MySQL 8+, so we avoid using `rank` unquoted.
    const [rankRows] = await db.query(
      `
        SELECT
          u.points,
          u.created_at,
          (
            SELECT COUNT(*) + 1
            FROM users u2
            WHERE u2.is_banned = FALSE
              AND (
                u2.points > u.points
                OR (u2.points = u.points AND u2.id < u.id)
              )
          ) AS \`rank\`
        FROM users u
        WHERE u.id = ?
        LIMIT 1
      `,
      [userId],
    );

    // 2. Get aggregate session stats (fallback to score-derived accuracy if accuracy is NULL)
    const [statRows] = await db.query(
      `
        SELECT
          COUNT(*) AS total_games,
          COALESCE(MAX(COALESCE(best_streak, score, 0)), 0) AS overall_best_streak,
          COALESCE(
            ROUND(
              AVG(
                CASE
                  WHEN accuracy IS NOT NULL THEN accuracy
                  WHEN total_questions > 0 THEN (score * 100.0 / total_questions)
                  ELSE 0
                END
              )
            ),
            0
          ) AS overall_avg_accuracy
        FROM game_sessions
        WHERE user_id = ? AND completed_at IS NOT NULL
      `,
      [userId],
    );

    // 3. Day streak (consecutive days with at least 1 completed game session)
    const [streakRows] = await db.query(
      `
        SELECT DATE(completed_at) AS played_on
        FROM game_sessions
        WHERE user_id = ? AND completed_at IS NOT NULL
        GROUP BY DATE(completed_at)
        ORDER BY played_on DESC
        LIMIT 60
      `,
      [userId],
    );

    const rank = Number(rankRows?.[0]?.rank || rankRows?.[0]?.global_rank || 0);
    const totalPoints = Number(rankRows?.[0]?.points || 0);
    const memberSinceAt = rankRows?.[0]?.created_at || null;
    const totalGames = Number(statRows?.[0]?.total_games || 0);
    const bestStreak = Number(statRows?.[0]?.overall_best_streak || 0);
    const avgAccuracy = Number(statRows?.[0]?.overall_avg_accuracy || 0);
    const dayStreak = computeDayStreak(streakRows?.map((r) => r.played_on));

    const stats = {
      globalRank: rank > 0 ? rank : '-',
      totalPoints,
      totalGames,
      bestStreak,
      dayStreak,
      avgAccuracy,
      memberSinceAt,
    };

    res.json({ success: true, stats });
  } catch (err) {
    next(err);
  }
};
