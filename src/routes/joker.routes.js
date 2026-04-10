const router = require("express").Router();
const auth = require("../middleware/auth");
const ctrl = require("../controllers/joker.controller");

router.post("/use", auth, ctrl.useJoker);
router.post("/buy", auth, ctrl.buyJoker);
router.get("/inventory", auth, ctrl.getInventory);

module.exports = router;
