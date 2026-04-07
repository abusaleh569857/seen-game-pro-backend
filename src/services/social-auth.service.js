const crypto = require("crypto");

const PROVIDERS = {
  google: "google",
  facebook: "facebook",
};

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

function getProviderColumn(provider) {
  if (provider === PROVIDERS.google) {
    return "google_id";
  }

  if (provider === PROVIDERS.facebook) {
    return "facebook_id";
  }

  throw new Error("Unsupported social provider");
}

function createFallbackPassword() {
  return crypto.randomBytes(32).toString("hex");
}

function sanitizeUsernamePart(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
}

function buildUsernameCandidates(profile) {
  const candidates = [];
  const fromName = sanitizeUsernamePart(profile.name || "");
  const fromEmail = sanitizeUsernamePart(profile.email.split("@")[0]);

  if (fromName) {
    candidates.push(fromName);
  }

  if (fromEmail && !candidates.includes(fromEmail)) {
    candidates.push(fromEmail);
  }

  if (candidates.length === 0) {
    candidates.push("player");
  }

  return candidates;
}

async function generateUniqueUsername(db, profile) {
  const candidates = buildUsernameCandidates(profile);

  for (const baseName of candidates) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const suffix =
        attempt === 0 ? "" : `_${crypto.randomInt(1000, 999999).toString()}`;
      const username = `${baseName}${suffix}`.slice(0, 50);
      const [rows] = await db.query(
        "SELECT id FROM users WHERE username = ? LIMIT 1",
        [username],
      );

      if (rows.length === 0) {
        return username;
      }
    }
  }

  return `player_${Date.now()}`.slice(0, 50);
}

async function readJson(url, options) {
  const response = await fetch(url, options);

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(errorBody || "Failed to verify social token");
  }

  return response.json();
}

async function verifyGoogleToken(token) {
  if (!process.env.GOOGLE_CLIENT_ID) {
    throw new Error("Google login is not configured on the server");
  }

  const tokenInfo = await readJson(
    `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`,
  );

  if (tokenInfo.aud !== process.env.GOOGLE_CLIENT_ID) {
    throw new Error("Invalid Google audience");
  }

  const grantedScopes = new Set((tokenInfo.scope || "").split(" ").filter(Boolean));
  if (!grantedScopes.has("email")) {
    throw new Error("Google email scope is required");
  }

  const userInfo = await readJson(
    "https://openidconnect.googleapis.com/v1/userinfo",
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  );

  if (!userInfo.email || !userInfo.email_verified) {
    throw new Error("Google account email is missing or not verified");
  }

  return {
    email: normalizeEmail(userInfo.email),
    name: userInfo.name || userInfo.given_name || userInfo.email.split("@")[0],
    providerUserId: userInfo.sub,
    avatarUrl: userInfo.picture || null,
  };
}

async function verifyFacebookToken(token) {
  if (!process.env.FACEBOOK_APP_ID || !process.env.FACEBOOK_APP_SECRET) {
    throw new Error("Facebook login is not configured on the server");
  }

  const appAccessToken = `${process.env.FACEBOOK_APP_ID}|${process.env.FACEBOOK_APP_SECRET}`;
  const debug = await readJson(
    `https://graph.facebook.com/debug_token?input_token=${encodeURIComponent(token)}&access_token=${encodeURIComponent(appAccessToken)}`,
  );

  const tokenData = debug.data;
  if (!tokenData?.is_valid || tokenData.app_id !== process.env.FACEBOOK_APP_ID) {
    throw new Error("Invalid Facebook token");
  }

  const profile = await readJson(
    `https://graph.facebook.com/me?fields=id,name,email,picture.type(large)&access_token=${encodeURIComponent(token)}`,
  );

  return {
    email: profile.email
      ? normalizeEmail(profile.email)
      : `facebook_${profile.id}@users.seen-game-pro.local`,
    name:
      profile.name ||
      (profile.email
        ? profile.email.split("@")[0]
        : `facebook_user_${String(profile.id).slice(-6)}`),
    providerUserId: profile.id,
    avatarUrl: profile.picture?.data?.url || null,
  };
}

async function verifySocialToken(provider, token) {
  if (!token) {
    throw new Error("Social access token is required");
  }

  if (provider === PROVIDERS.google) {
    return verifyGoogleToken(token);
  }

  if (provider === PROVIDERS.facebook) {
    return verifyFacebookToken(token);
  }

  throw new Error("Unsupported social provider");
}

module.exports = {
  PROVIDERS,
  createFallbackPassword,
  generateUniqueUsername,
  getProviderColumn,
  normalizeEmail,
  verifySocialToken,
};
