const express = require("express");
const router = express.Router();
const pool = require("../config/db");

router.get("/", async (req, res) => {
  try {
    const [data] = await pool.query("SELECT id, nombre FROM pacientes");
    res.json({ ok: true, data });
  } catch (err) {
    res.status(500).json({ ok: false });
  }
});

module.exports = router;