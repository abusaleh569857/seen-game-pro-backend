const mysql = require("mysql2/promise");
require("dotenv").config();

const dbConfig = {
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  port: process.env.DB_PORT,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
};

// Aiven & Cloud databases usually require SSL.
// DB_SSL=true will activate this block.
if (process.env.DB_SSL === "true") {
  dbConfig.ssl = {
    rejectUnauthorized: false, // Bypasses strict CA requirement, making connection easier
  };
}

console.log("Connecting to Host:", process.env.DB_HOST);

const pool = mysql.createPool(dbConfig);

module.exports = pool;
