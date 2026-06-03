// ============================================================
// ARCHIVO: backend/src/routes/dashboard.routes.js
// DESCRIPCIÓN: Rutas Dashboard Sistema de Camas Hospitalarias
// ============================================================

const express = require("express");
const router = express.Router();

const {
  obtenerDashboard,
  obtenerMapaCamas
} = require("../controllers/dashboard.controller");

// Dashboard principal
// GET /api/dashboard?hospital_id=1&area_id=2
router.get("/", obtenerDashboard);

router.get("/mapa", obtenerMapaCamas);

module.exports = router;