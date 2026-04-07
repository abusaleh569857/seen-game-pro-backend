const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
require("dotenv").config();
const { ensureAuthSchema } = require("./services/auth-schema.service");

const app = express();

app.use(helmet());

// ===============================================
// CORS Configuration (Fixed)
// ===============================================
const allowedOrigins = [
  "http://localhost:3000",
  "https://seen-pro-game-frontend.vercel.app", // আপনার অরিজিনাল ভেরসেল লিঙ্ক
];

app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin || allowedOrigins.indexOf(origin) !== -1) {
        callback(null, true);
      } else {
        callback(new Error("Not allowed by CORS"));
      }
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

app.use(express.json());

const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  message: { success: false, message: "Too many requests" },
});
app.use(globalLimiter);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { success: false, message: "Too many login attempts" },
});

app.use("/api/auth/login", authLimiter);
app.use("/api/auth/register", authLimiter);
app.use("/api/auth/social", authLimiter);

app.use("/api/auth", require("./routes/auth.routes"));
app.use("/api/quiz", require("./routes/quiz.routes"));
app.use("/api/questions", require("./routes/question.routes"));
app.use("/api/payment", require("./routes/payment.routes"));
app.use("/api/joker", require("./routes/joker.routes"));
app.use("/api/leaderboard", require("./routes/leaderboard.routes"));
app.use("/api/admin", require("./routes/admin.routes"));

app.use((err, req, res, next) => {
  console.error("Global error:", err.message);
  res.status(err.status || 500).json({
    success: false,
    message: err.message || "Internal server error",
  });
});

app.get("/", (req, res) => {
  res.send("Server Running!");
});

const PORT = process.env.PORT || 5000;

async function startServer() {
  await ensureAuthSchema();
  app.listen(PORT, () => console.log(`Backend running on port ${PORT}`));
}

startServer().catch((error) => {
  console.error("Startup failed:", error.message);
  process.exit(1);
});
