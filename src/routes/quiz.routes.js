const router = require("express").Router();
const auth = require("../middleware/auth");
const ctrl = require("../controllers/quiz.controller");

router.get("/start", auth, ctrl.startQuiz);
router.post("/answer-check", auth, ctrl.checkAnswer);
router.post("/submit", auth, ctrl.submitQuiz);
router.get("/history", auth, ctrl.getHistory);

module.exports = router;
