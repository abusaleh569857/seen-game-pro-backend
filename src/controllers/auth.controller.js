const db = require("../config/db");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const {
  createFallbackPassword,
  generateUniqueUsername,
  getProviderColumn,
  normalizeEmail,
  verifySocialToken,
} = require("../services/social-auth.service");

function generateAccessToken(user) {
  return jwt.sign(
    { id: user.id, role: user.role },
    process.env.JWT_ACCESS_SECRET,
    { expiresIn: "15m" },
  );
}

function generateRefreshToken(user) {
  return jwt.sign({ id: user.id }, process.env.JWT_REFRESH_SECRET, {
    expiresIn: "7d",
  });
}

function buildUserPayload(user) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    qeemBalance: parseFloat(user.qeem_balance),
    points: user.points,
    avatarUrl: user.avatar_url || null,
    createdAt: user.created_at || null,
  };
}

async function storeRefreshToken(userId, refreshToken) {
  await db.query(
    "INSERT INTO refresh_tokens (user_id, token, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 7 DAY))",
    [userId, refreshToken],
  );
}

async function issueAuthResponse(res, user) {
  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);

  await storeRefreshToken(user.id, refreshToken);

  res.json({
    success: true,
    accessToken,
    refreshToken,
    user: buildUserPayload(user),
  });
}

exports.register = async (req, res, next) => {
  try {
    const { username, email, password } = req.body;
    if (!username || !email || !password)
      return res
        .status(400)
        .json({ success: false, message: "All fields are required" });
    if (password.length < 6)
      return res
        .status(400)
        .json({
          success: false,
          message: "Password must be at least 6 characters",
        });

    const normalizedEmail = normalizeEmail(email);

    const [existing] = await db.query(
      "SELECT id FROM users WHERE email = ? OR username = ?",
      [normalizedEmail, username],
    );
    if (existing.length > 0)
      return res
        .status(409)
        .json({ success: false, message: "Email or username already exists" });

    const hash = await bcrypt.hash(password, 12);
    const [result] = await db.query(
      "INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)",
      [username, normalizedEmail, hash],
    );

    const user = { id: result.insertId, role: "user" };
    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);

    await storeRefreshToken(user.id, refreshToken);

    res.status(201).json({ success: true, accessToken, refreshToken });
  } catch (err) {
    next(err);
  }
};

exports.login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password)
      return res
        .status(400)
        .json({ success: false, message: "Email and password required" });

    const normalizedEmail = normalizeEmail(email);

    const [rows] = await db.query(
      "SELECT id, username, email, password_hash, role, qeem_balance, points, is_banned, avatar_url, created_at FROM users WHERE email = ?",
      [normalizedEmail],
    );
    if (rows.length === 0)
      return res
        .status(401)
        .json({ success: false, message: "Invalid credentials" });

    const user = rows[0];
    if (user.is_banned)
      return res
        .status(403)
        .json({ success: false, message: "Your account has been banned" });

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch)
      return res
        .status(401)
        .json({ success: false, message: "Invalid credentials" });

    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);

    await storeRefreshToken(user.id, refreshToken);

    res.json({ success: true, accessToken, refreshToken, user: buildUserPayload(user) });
  } catch (err) {
    next(err);
  }
};

exports.socialAuth = async (req, res, next) => {
  try {
    const provider = String(req.body.provider || "").trim().toLowerCase();
    const token = String(req.body.token || "").trim();
    const providerColumn = getProviderColumn(provider);
    const socialProfile = await verifySocialToken(provider, token);

    const [providerRows] = await db.query(
      `SELECT id, username, email, role, qeem_balance, points, is_banned, avatar_url, created_at, ${providerColumn}
       FROM users
       WHERE ${providerColumn} = ?
       LIMIT 1`,
      [socialProfile.providerUserId],
    );

    let user = providerRows[0] || null;

    if (!user) {
      const [emailRows] = await db.query(
        `SELECT id, username, email, role, qeem_balance, points, is_banned, avatar_url, created_at, ${providerColumn}
         FROM users
         WHERE email = ?
         LIMIT 1`,
        [socialProfile.email],
      );

      user = emailRows[0] || null;
    }

    if (user?.is_banned) {
      return res
        .status(403)
        .json({ success: false, message: "Your account has been banned" });
    }

    if (!user) {
      const username = await generateUniqueUsername(db, socialProfile);
      const passwordHash = await bcrypt.hash(createFallbackPassword(), 12);
      const [result] = await db.query(
        `INSERT INTO users (username, email, password_hash, ${providerColumn}, avatar_url)
         VALUES (?, ?, ?, ?, ?)`,
        [
          username,
          socialProfile.email,
          passwordHash,
          socialProfile.providerUserId,
          socialProfile.avatarUrl,
        ],
      );

      const [newUserRows] = await db.query(
        `SELECT id, username, email, role, qeem_balance, points, is_banned, avatar_url, created_at, ${providerColumn}
         FROM users
         WHERE id = ?
         LIMIT 1`,
        [result.insertId],
      );

      user = newUserRows[0];
    } else if (!user[providerColumn] || user.avatar_url !== socialProfile.avatarUrl) {
      await db.query(
        `UPDATE users
         SET ${providerColumn} = ?, avatar_url = COALESCE(?, avatar_url)
         WHERE id = ?`,
        [socialProfile.providerUserId, socialProfile.avatarUrl, user.id],
      );

      const [updatedRows] = await db.query(
        `SELECT id, username, email, role, qeem_balance, points, is_banned, avatar_url, created_at, ${providerColumn}
         FROM users
         WHERE id = ?
         LIMIT 1`,
        [user.id],
      );

      user = updatedRows[0];
    }

    await issueAuthResponse(res, user);
  } catch (err) {
    err.status = err.status || 400;
    next(err);
  }
};

exports.refresh = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken)
      return res
        .status(401)
        .json({ success: false, message: "Refresh token required" });

    const [rows] = await db.query(
      "SELECT * FROM refresh_tokens WHERE token = ? AND expires_at > NOW()",
      [refreshToken],
    );
    if (rows.length === 0)
      return res
        .status(401)
        .json({ success: false, message: "Invalid or expired refresh token" });

    const payload = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
    const [users] = await db.query("SELECT id, role FROM users WHERE id = ?", [
      payload.id,
    ]);
    if (users.length === 0)
      return res
        .status(401)
        .json({ success: false, message: "User not found" });

    const newAccessToken = generateAccessToken(users[0]);
    res.json({ success: true, accessToken: newAccessToken });
  } catch (err) {
    next(err);
  }
};

exports.logout = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;
    if (refreshToken) {
      await db.query("DELETE FROM refresh_tokens WHERE token = ?", [
        refreshToken,
      ]);
    }
    res.json({ success: true, message: "Logged out successfully" });
  } catch (err) {
    next(err);
  }
};
