const express = require("express");
const {
  getWallet,
  getCreditLedger,
} = require("../services/creditService");
const { authenticateToken, validateXsrf } = require("../services/authService");

const router = express.Router();
router.use(express.json({ limit: "100kb" }));

router.use(authenticateToken);
router.use(validateXsrf);

router.get("/me", (req, res) => {
  try {
    const wallet = getWallet(req.userId);
    res.json(wallet);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || "Failed to get wallet." });
  }
});

router.get("/ledger", (req, res) => {
  try {
    const limit = parseInt(req.query.limit, 10) || 50;
    const offset = parseInt(req.query.offset, 10) || 0;
    const ledger = getCreditLedger(req.userId, { limit, offset });
    res.json({ ledger, limit, offset });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || "Failed to get ledger." });
  }
});

module.exports = router;
