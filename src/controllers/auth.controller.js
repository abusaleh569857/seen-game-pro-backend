const db = require("../config/db");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { sendPasswordResetEmail } = require("../services/mail.service");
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

const PASSWORD_RESET_TOKEN_TTL_MINUTES = Number(process.env.PASSWORD_RESET_TOKEN_TTL_MINUTES || 30);

function hashResetToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

function getPasswordValidationError(password) {
  if (typeof password !== "string" || password.length < 6) {
    return "Password must be at least 6 characters";
  }
  if (!/[a-z]/.test(password)) {
    return "Password must include at least one lowercase letter";
  }
  if (!/[A-Z]/.test(password)) {
    return "Password must include at least one uppercase letter";
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return "Password must include at least one special character";
  }
  return "";
}

function getUsernameValidationError(username) {
  if (typeof username !== "string" || username.trim().length < 3) {
    return "Username must be at least 3 characters";
  }
  if (username.trim().length > 50) {
    return "Username must be 50 characters or fewer";
  }
  if (!/^[A-Za-z0-9_]+$/.test(username.trim())) {
    return "Username can contain only letters, numbers, and underscore";
  }
  return "";
}

function buildResetUrl(rawToken) {
  const frontendBaseUrl = (process.env.FRONTEND_URL || "http://localhost:3000").replace(/\/+$/, "");
  return `${frontendBaseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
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
    const passwordValidationError = getPasswordValidationError(password);
    if (passwordValidationError) {
      return res.status(400).json({
        success: false,
        message: passwordValidationError,
      });
    }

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

exports.forgotPassword = async (req, res, next) => {
  try {
    const emailInput = String(req.body?.email || "").trim();
    if (!emailInput) {
      return res.status(400).json({ success: false, message: "Email is required" });
    }

    const normalizedEmail = normalizeEmail(emailInput);
    const [users] = await db.query(
      "SELECT id, username, email, is_banned FROM users WHERE email = ? LIMIT 1",
      [normalizedEmail],
    );

    // Always return success to prevent email enumeration.
    const genericResponse = {
      success: true,
      message: "If the email exists, a reset link has been sent.",
    };

    if (users.length === 0 || users[0].is_banned) {
      return res.json(genericResponse);
    }

    const user = users[0];
    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashResetToken(rawToken);
    const expiresAt = new Date(Date.now() + PASSWORD_RESET_TOKEN_TTL_MINUTES * 60 * 1000);

    await db.query(
      "DELETE FROM password_reset_tokens WHERE user_id = ? OR expires_at < NOW() OR used_at IS NOT NULL",
      [user.id],
    );
    await db.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
       VALUES (?, ?, ?)`,
      [user.id, tokenHash, expiresAt],
    );

    const resetUrl = buildResetUrl(rawToken);
    await sendPasswordResetEmail({
      to: user.email,
      username: user.username,
      resetUrl,
      expiresMinutes: PASSWORD_RESET_TOKEN_TTL_MINUTES,
    });

    return res.json(genericResponse);
  } catch (err) {
    next(err);
  }
};

exports.verifyResetToken = async (req, res, next) => {
  try {
    const rawToken = String(req.body?.token || "").trim();
    if (!rawToken) {
      return res.status(400).json({ success: false, message: "Reset token is required" });
    }

    const tokenHash = hashResetToken(rawToken);
    const [rows] = await db.query(
      `SELECT id
       FROM password_reset_tokens
       WHERE token_hash = ?
         AND used_at IS NULL
         AND expires_at > NOW()
       LIMIT 1`,
      [tokenHash],
    );

    if (rows.length === 0) {
      return res.status(400).json({ success: false, message: "Invalid or expired reset link" });
    }

    return res.json({ success: true, message: "Reset token is valid" });
  } catch (err) {
    next(err);
  }
};

exports.resetPassword = async (req, res, next) => {
  try {
    const rawToken = String(req.body?.token || "").trim();
    const newPassword = String(req.body?.password || "");

    if (!rawToken || !newPassword) {
      return res.status(400).json({ success: false, message: "Token and password are required" });
    }

    const passwordValidationError = getPasswordValidationError(newPassword);
    if (passwordValidationError) {
      return res.status(400).json({ success: false, message: passwordValidationError });
    }

    const tokenHash = hashResetToken(rawToken);
    const [rows] = await db.query(
      `SELECT prt.id, prt.user_id, u.is_banned
       FROM password_reset_tokens prt
       JOIN users u ON u.id = prt.user_id
       WHERE prt.token_hash = ?
         AND prt.used_at IS NULL
         AND prt.expires_at > NOW()
       LIMIT 1`,
      [tokenHash],
    );

    if (rows.length === 0 || rows[0].is_banned) {
      return res.status(400).json({ success: false, message: "Invalid or expired reset link" });
    }

    const tokenRow = rows[0];
    const nextHash = await bcrypt.hash(newPassword, 12);

    await db.query("UPDATE users SET password_hash = ? WHERE id = ?", [nextHash, tokenRow.user_id]);
    await db.query("UPDATE password_reset_tokens SET used_at = NOW() WHERE id = ?", [tokenRow.id]);
    await db.query("DELETE FROM refresh_tokens WHERE user_id = ?", [tokenRow.user_id]);

    return res.json({ success: true, message: "Password reset successful" });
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

exports.updateProfile = async (req, res, next) => {
  try {
    const userId = Number(req.user?.id || 0);
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const incomingUsername = String(req.body?.username || "").trim();
    const incomingEmailRaw = String(req.body?.email || "").trim();
    const incomingCurrentPassword = String(req.body?.currentPassword || "");
    const incomingNewPassword = String(req.body?.newPassword || "");

    if (!incomingUsername || !incomingEmailRaw) {
      return res.status(400).json({ success: false, message: "Username and email are required" });
    }

    const usernameValidationError = getUsernameValidationError(incomingUsername);
    if (usernameValidationError) {
      return res.status(400).json({ success: false, message: usernameValidationError });
    }

    const normalizedEmail = normalizeEmail(incomingEmailRaw);
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(normalizedEmail)) {
      return res.status(400).json({ success: false, message: "Invalid email address" });
    }

    const [rows] = await db.query(
      `SELECT id, username, email, password_hash, role, qeem_balance, points, is_banned, avatar_url, created_at
       FROM users
       WHERE id = ?
       LIMIT 1`,
      [userId],
    );

    if (rows.length === 0 || rows[0].is_banned) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const currentUser = rows[0];

    const [emailTaken] = await db.query(
      "SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1",
      [normalizedEmail, userId],
    );
    if (emailTaken.length > 0) {
      return res.status(409).json({ success: false, message: "Email already in use" });
    }

    const [usernameTaken] = await db.query(
      "SELECT id FROM users WHERE username = ? AND id <> ? LIMIT 1",
      [incomingUsername, userId],
    );
    if (usernameTaken.length > 0) {
      return res.status(409).json({ success: false, message: "Username already in use" });
    }

    let nextPasswordHash = null;
    if (incomingNewPassword) {
      if (!incomingCurrentPassword) {
        return res.status(400).json({ success: false, message: "Current password is required to change password" });
      }

      const isCurrentPasswordValid = await bcrypt.compare(incomingCurrentPassword, currentUser.password_hash);
      if (!isCurrentPasswordValid) {
        return res.status(400).json({ success: false, message: "Current password is incorrect" });
      }

      const passwordValidationError = getPasswordValidationError(incomingNewPassword);
      if (passwordValidationError) {
        return res.status(400).json({ success: false, message: passwordValidationError });
      }

      const isSamePassword = await bcrypt.compare(incomingNewPassword, currentUser.password_hash);
      if (isSamePassword) {
        return res.status(400).json({ success: false, message: "New password must be different from current password" });
      }

      nextPasswordHash = await bcrypt.hash(incomingNewPassword, 12);
    }

    if (nextPasswordHash) {
      await db.query(
        "UPDATE users SET username = ?, email = ?, password_hash = ? WHERE id = ?",
        [incomingUsername, normalizedEmail, nextPasswordHash, userId],
      );
      await db.query("DELETE FROM refresh_tokens WHERE user_id = ?", [userId]);
    } else {
      await db.query(
        "UPDATE users SET username = ?, email = ? WHERE id = ?",
        [incomingUsername, normalizedEmail, userId],
      );
    }

    const [updatedRows] = await db.query(
      `SELECT id, username, email, role, qeem_balance, points, avatar_url, created_at
       FROM users
       WHERE id = ?
       LIMIT 1`,
      [userId],
    );

    return res.json({
      success: true,
      message: "Profile updated successfully",
      user: buildUserPayload(updatedRows[0]),
      passwordChanged: Boolean(nextPasswordHash),
    });
  } catch (err) {
    next(err);
  }
};
