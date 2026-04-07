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

module.exports = {
  ensureAuthSchema,
};
