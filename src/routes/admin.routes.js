const router = require("express").Router();
const auth = require("../middleware/auth");
const isAdmin = require("../middleware/isAdmin");
const ctrl = require("../controllers/admin.controller");

router.use(auth, isAdmin);

router.get("/users", ctrl.getUsers);
router.patch("/users/:id/ban", ctrl.toggleBan);
router.get("/stats", ctrl.getStats);

module.exports = router;
