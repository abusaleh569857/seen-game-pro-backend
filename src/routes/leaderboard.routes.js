const router = require("express").Router();
const ctrl = require("../controllers/leaderboard.controller");

router.get("/", ctrl.getLeaderboard);

module.exports = router;
