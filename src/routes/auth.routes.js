const router = require("express").Router();
const ctrl = require("../controllers/auth.controller");
const auth = require("../middleware/auth");

router.post("/register", ctrl.register);
router.post("/login", ctrl.login);
router.post("/social", ctrl.socialAuth);
router.post("/forgot-password", ctrl.forgotPassword);
router.post("/reset-password/verify", ctrl.verifyResetToken);
router.post("/reset-password", ctrl.resetPassword);
router.post("/refresh", ctrl.refresh);
router.post("/logout", ctrl.logout);
router.put("/profile", auth, ctrl.updateProfile);

module.exports = router;
