const router = require("express").Router();
const BedEngine = require("../services/bedEngine.service");

// Ejecutar asignación automática global
router.post("/process", async (req, res) => {
  try {
    await BedEngine.processPendingRequests();
    res.json({ ok: true, message: "Motor ejecutado" });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

module.exports = router;