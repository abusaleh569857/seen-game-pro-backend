const db = require("../config/db");

exports.getLeaderboard = async (req, res, next) => {
  try {
    const period = String(req.query.period || "all").toLowerCase();
    const safePeriod = period === "week" || period === "month" ? period : "all";
    const lang = String(req.query.lang || "ar").toLowerCase();

    const periodFilterSql =
      safePeriod === "week"
        ? "AND gs.completed_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)"
        : safePeriod === "month"
          ? "AND gs.completed_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)"
          : "";

    const [rows] = await db.query(
      `
        SELECT
          u.id,
          u.username,
          u.avatar_url,
          u.points AS total_points,
          COALESCE(s.games_played, 0) AS games_played,
          COALESCE(s.period_points, 0) AS period_points,
          COALESCE(s.best_streak, 0) AS best_streak,
          c.name_en AS favorite_category_en,
          c.name_ar AS favorite_category_ar,
          c.name_fr AS favorite_category_fr,
          c.name_es AS favorite_category_es
        FROM users u
        LEFT JOIN (
          SELECT
            gs.user_id,
            COUNT(*) AS games_played,
            SUM(gs.score * 10) AS period_points,
            MAX(gs.best_streak) AS best_streak
          FROM game_sessions gs
          WHERE gs.completed_at IS NOT NULL
            ${periodFilterSql}
          GROUP BY gs.user_id
        ) s ON s.user_id = u.id
        LEFT JOIN categories c ON c.id = (
          SELECT gs2.category_id
          FROM game_sessions gs2
          WHERE gs2.user_id = u.id
            AND gs2.completed_at IS NOT NULL
            ${periodFilterSql.replaceAll("gs.", "gs2.")}
          GROUP BY gs2.category_id
          ORDER BY COUNT(*) DESC, MAX(gs2.completed_at) DESC
          LIMIT 1
        )
        WHERE u.is_banned = FALSE
        ORDER BY
          ${safePeriod === "all" ? "u.points" : "COALESCE(s.period_points, 0)"} DESC,
          u.points DESC,
          u.id ASC
        LIMIT 100
      `,
    );

    const emptyCategoryLabelByLang = {
      en: "No game played",
      ar: "لم يلعب بعد",
      fr: "Aucune partie jouee",
      es: "Sin partidas jugadas",
    };

    const withRanks = rows.map((row, index) => {
      const displayPoints = safePeriod === "all" ? Number(row.total_points || 0) : Number(row.period_points || 0);

      return {
        id: row.id,
        rank: index + 1,
        username: row.username,
        avatar_url: row.avatar_url,
        points: displayPoints,
        total_points: Number(row.total_points || 0),
        games_played: Number(row.games_played || 0),
        best_streak: Number(row.best_streak || 0),
        favorite_category: {
          en: row.favorite_category_en || row.favorite_category_ar || row.favorite_category_fr || row.favorite_category_es || emptyCategoryLabelByLang.en,
          ar: row.favorite_category_ar || row.favorite_category_en || row.favorite_category_fr || row.favorite_category_es || emptyCategoryLabelByLang.ar,
          fr: row.favorite_category_fr || row.favorite_category_en || row.favorite_category_ar || row.favorite_category_es || emptyCategoryLabelByLang.fr,
          es: row.favorite_category_es || row.favorite_category_en || row.favorite_category_ar || row.favorite_category_fr || emptyCategoryLabelByLang.es,
        },
      };
    });

    const [categoryRows] = await db.query(
      `
        SELECT
          c.id,
          c.name_en,
          c.name_ar,
          c.name_fr,
          c.name_es,
          COUNT(*) AS games_count
        FROM game_sessions gs
        JOIN categories c ON c.id = gs.category_id
        WHERE gs.completed_at IS NOT NULL
          ${periodFilterSql}
        GROUP BY c.id, c.name_en, c.name_ar, c.name_fr, c.name_es
        ORDER BY games_count DESC
        LIMIT 6
      `,
    );

    const topCategories = categoryRows.map((row) => ({
      id: row.id,
      games_count: Number(row.games_count || 0),
      name: {
        en: row.name_en,
        ar: row.name_ar || row.name_en,
        fr: row.name_fr || row.name_en,
        es: row.name_es || row.name_en,
      },
    }));

    const [countRows] = await db.query(
      "SELECT COUNT(*) AS total_players FROM users WHERE is_banned = FALSE",
    );
    const totalPlayers = Number(countRows?.[0]?.total_players || withRanks.length);

    const now = new Date();
    const deadlineAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0));

    res.json({
      success: true,
      leaderboard: withRanks,
      summary: {
        period: safePeriod,
        lang,
        updatedAt: new Date().toISOString(),
        totalPlayers,
        deadlineAt: deadlineAt.toISOString(),
        topCategories,
      },
    });
  } catch (err) {
    next(err);
  }
};
