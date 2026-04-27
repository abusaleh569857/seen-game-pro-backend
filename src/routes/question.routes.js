const router = require("express").Router();
const auth = require("../middleware/auth");
const isAdmin = require("../middleware/isAdmin");
const ctrl = require("../controllers/question.controller");

router.get("/categories", ctrl.getCategories);
router.post("/generate", auth, isAdmin, ctrl.generateQuestions);
router.get("/by-ids", auth, isAdmin, ctrl.getQuestionsByIds);
router.get("/", auth, isAdmin, ctrl.getAllQuestions);
router.put("/:id", auth, isAdmin, ctrl.updateQuestion);
router.delete("/:id", auth, isAdmin, ctrl.deleteQuestion);

module.exports = router;
