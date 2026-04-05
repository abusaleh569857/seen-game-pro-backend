const db = require("../config/db");

exports.getLeaderboard = async (req, res, next) => {
  try {
    const [rows] = await db.query(
      `SELECT id, username, points, avatar_url,
              (SELECT COUNT(*) FROM game_sessions WHERE user_id = users.id AND completed_at IS NOT NULL) as games_played
       FROM users
       WHERE is_banned = FALSE
       ORDER BY points DESC
       LIMIT 50`,
    );
    res.json({ success: true, leaderboard: rows });
  } catch (err) {
    next(err);
  }
};
