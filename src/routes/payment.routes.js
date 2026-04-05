const router = require("express").Router();
const auth = require("../middleware/auth");
const ctrl = require("../controllers/payment.controller");

router.post("/create", auth, ctrl.createCharge);
router.get("/callback", ctrl.paymentCallback);
router.post("/webhook", ctrl.webhook);
router.get("/packages", ctrl.getPackages);

module.exports = router;
