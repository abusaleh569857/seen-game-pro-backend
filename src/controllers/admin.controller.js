const db = require("../config/db");

exports.getUsers = async (req, res, next) => {
  try {
    const { search, page = 1, limit = 20 } = req.query;
    const offset = (page - 1) * limit;
    let query =
      "SELECT id, username, email, role, qeem_balance, points, is_banned, created_at FROM users WHERE 1=1";
    const params = [];
    if (search) {
      query += " AND (username LIKE ? OR email LIKE ?)";
      params.push(`%${search}%`, `%${search}%`);
    }
    query += " ORDER BY created_at DESC LIMIT ? OFFSET ?";
    params.push(parseInt(limit), offset);
    const [rows] = await db.query(query, params);
    const [[{ total }]] = await db.query("SELECT COUNT(*) as total FROM users");
    res.json({ success: true, users: rows, total });
  } catch (err) {
    next(err);
  }
};

exports.toggleBan = async (req, res, next) => {
  try {
    const { id } = req.params;
    const [users] = await db.query("SELECT is_banned FROM users WHERE id = ?", [
      id,
    ]);
    if (!users.length)
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    const newBanStatus = !users[0].is_banned;
    await db.query("UPDATE users SET is_banned = ? WHERE id = ?", [
      newBanStatus,
      id,
    ]);
    res.json({ success: true, isBanned: newBanStatus });
  } catch (err) {
    next(err);
  }
};

exports.getStats = async (req, res, next) => {
  try {
    const [[{ totalUsers }]] = await db.query(
      "SELECT COUNT(*) as totalUsers FROM users",
    );
    const [[{ totalQuestions }]] = await db.query(
      "SELECT COUNT(*) as totalQuestions FROM questions WHERE is_active = TRUE",
    );
    const [[{ totalGames }]] = await db.query(
      "SELECT COUNT(*) as totalGames FROM game_sessions WHERE completed_at IS NOT NULL",
    );
    const [[{ totalRevenue }]] = await db.query(
      "SELECT COALESCE(SUM(amount),0) as totalRevenue FROM transactions WHERE status = 'success'",
    );
    res.json({
      success: true,
      stats: { totalUsers, totalQuestions, totalGames, totalRevenue },
    });
  } catch (err) {
    next(err);
  }
};
