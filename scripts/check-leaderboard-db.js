const mysql = require('mysql2/promise');
require('dotenv').config();

async function checkUsers() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
    port: process.env.DB_PORT,
    ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : null,
  });

  try {
    console.log('--- USERS TABLE ---');
    const [users] = await connection.execute('SELECT id, username, points, is_banned FROM users');
    console.table(users);

    console.log('\n--- GAME SESSIONS (RECENT) ---');
    const [sessions] = await connection.execute('SELECT id, user_id, score, completed_at FROM game_sessions ORDER BY completed_at DESC LIMIT 10');
    console.table(sessions);

  } catch (err) {
    console.error(err);
  } finally {
    await connection.end();
  }
}

checkUsers();
