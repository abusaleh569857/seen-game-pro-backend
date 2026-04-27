const db = require("../config/db");

async function ensureColumn(tableName, columnName, definition) {
  const [rows] = await db.query(
    `
      SELECT 1
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND COLUMN_NAME = ?
      LIMIT 1
    `,
    [tableName, columnName],
  );

  if (rows.length === 0) {
    await db.query(
      `ALTER TABLE \`${tableName}\` ADD COLUMN \`${columnName}\` ${definition}`,
    );
  }
}

async function ensureIndex(tableName, indexName, definition) {
  const [rows] = await db.query(
    `
      SELECT 1
      FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND INDEX_NAME = ?
      LIMIT 1
    `,
    [tableName, indexName],
  );

  if (rows.length === 0) {
    await db.query(`ALTER TABLE \`${tableName}\` ADD ${definition}`);
  }
}

async function getColumn(tableName, columnName) {
  const [rows] = await db.query(
    `
      SELECT COLUMN_DEFAULT, IS_NULLABLE, COLUMN_TYPE, EXTRA
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND COLUMN_NAME = ?
      LIMIT 1
    `,
    [tableName, columnName],
  );

  return rows[0] || null;
}

async function ensureQuizSchema() {
  await ensureColumn("game_sessions", "correct_answers_json", "JSON NULL AFTER `total_questions`");
  await ensureColumn("game_sessions", "best_streak", "INT DEFAULT 0 AFTER `score`");
  await ensureColumn("game_sessions", "accuracy", "DECIMAL(5,2) DEFAULT 0.00 AFTER `best_streak`");

  await db.query(`
    CREATE TABLE IF NOT EXISTS \`user_question_history\` (
      \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      \`user_id\` BIGINT UNSIGNED NOT NULL,
      \`question_id\` BIGINT UNSIGNED NOT NULL,
      \`category_id\` BIGINT UNSIGNED NOT NULL,
      \`language\` ENUM('ar','en','fr','es') NOT NULL DEFAULT 'en',
      \`times_seen\` INT UNSIGNED NOT NULL DEFAULT 1,
      \`first_seen_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      \`last_seen_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (\`id\`),
      UNIQUE KEY \`uniq_user_question\` (\`user_id\`, \`question_id\`),
      KEY \`idx_uqh_user_cat_lang_seen\` (\`user_id\`, \`category_id\`, \`language\`, \`last_seen_at\`),
      KEY \`idx_uqh_question\` (\`question_id\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const completedAtColumn = await getColumn("game_sessions", "completed_at");

  if (completedAtColumn) {
    const isNullable = completedAtColumn.IS_NULLABLE === "YES";
    const hasUnexpectedDefault =
      completedAtColumn.COLUMN_DEFAULT !== null ||
      String(completedAtColumn.EXTRA || "").toLowerCase().includes("on update");

    if (!isNullable || hasUnexpectedDefault) {
      await db.query(
        "ALTER TABLE `game_sessions` MODIFY COLUMN `completed_at` TIMESTAMP NULL DEFAULT NULL",
      );
    }
  }
}

async function ensureAuthSchema() {
  await ensureColumn("users", "google_id", "VARCHAR(191) NULL");
  await ensureColumn("users", "facebook_id", "VARCHAR(191) NULL");
  await ensureColumn("users", "avatar_url", "VARCHAR(512) NULL");

  await ensureIndex("users", "uniq_users_google_id", "UNIQUE INDEX `uniq_users_google_id` (`google_id`)");
  await ensureIndex(
    "users",
    "uniq_users_facebook_id",
    "UNIQUE INDEX `uniq_users_facebook_id` (`facebook_id`)",
  );
}

async function ensurePasswordResetSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS \`password_reset_tokens\` (
      \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      \`user_id\` BIGINT UNSIGNED NOT NULL,
      \`token_hash\` CHAR(64) NOT NULL,
      \`expires_at\` DATETIME NOT NULL,
      \`used_at\` DATETIME NULL DEFAULT NULL,
      \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (\`id\`),
      UNIQUE KEY \`uniq_password_reset_token_hash\` (\`token_hash\`),
      KEY \`idx_password_reset_user_id\` (\`user_id\`),
      KEY \`idx_password_reset_expires_at\` (\`expires_at\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}

async function ensureLanguageEnum(tableName, defaultClause) {
  const languageColumn = await getColumn(tableName, "language");

  if (!languageColumn) {
    return;
  }

  const columnType = String(languageColumn.COLUMN_TYPE || "");
  const hasUrdu = columnType.includes("'ur'");
  const hasSpanish = columnType.includes("'es'");

  if (hasUrdu && !hasSpanish) {
    await db.query(
      `ALTER TABLE \`${tableName}\` MODIFY COLUMN \`language\` ENUM('ar','en','fr','ur','es') ${defaultClause}`,
    );
  }

  if (hasUrdu) {
    await db.query(`UPDATE \`${tableName}\` SET \`language\` = 'es' WHERE \`language\` = 'ur'`);
  }

  if (hasUrdu || !hasSpanish) {
    await db.query(
      `ALTER TABLE \`${tableName}\` MODIFY COLUMN \`language\` ENUM('ar','en','fr','es') ${defaultClause}`,
    );
  }
}

async function ensureLanguageSchema() {
  await ensureColumn("categories", "name_es", "VARCHAR(100) NULL AFTER `name_fr`");

  const [urduColumnRows] = await db.query(
    `
      SELECT 1
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'categories'
        AND COLUMN_NAME = 'name_ur'
      LIMIT 1
    `,
  );

  if (urduColumnRows.length > 0) {
    await db.query(
      "UPDATE `categories` SET `name_es` = COALESCE(NULLIF(`name_es`, ''), `name_ur`) WHERE `name_ur` IS NOT NULL",
    );
  }

  await ensureLanguageEnum("questions", "NOT NULL DEFAULT 'ar'");
  await ensureLanguageEnum("game_sessions", "NULL DEFAULT NULL");
}

module.exports = {
  ensureAuthSchema,
  ensureLanguageSchema,
  ensurePasswordResetSchema,
  ensureQuizSchema,
};
