// ============================================================
// ARCHIVO: backend/src/routes/camas.routes.js
// DESCRIPCIÓN: Rutas Gestión de Camas Hospitalarias
// ============================================================

const express = require("express");
const router = express.Router();

const {
  listarCamas,
  detalleCama,
  cambiarEstado,
  crearCama,
  mapaCamas
} = require("../controllers/camas.controller");

// ============================================================
// LISTADOS
// ============================================================

// GET /api/camas
router.get("/", listarCamas);

// GET /api/camas/mapa
router.get("/mapa", mapaCamas);

// GET /api/camas/15
router.get("/:id", detalleCama);

// ============================================================
// CREACIÓN
// ============================================================

// POST /api/camas
router.post("/", crearCama);

// ============================================================
// CAMBIO DE ESTADO
// ============================================================

// PATCH /api/camas/15/estado
const verifyToken = require("../middleware/auth.middleware");

router.patch("/:id/estado", verifyToken, cambiarEstado);


// ============================================================
// DISPONIBLES POR ÁREA (LO QUE TE FALTA)
// ============================================================

const {
  camasDisponibles
} = require("../controllers/solicitudes.controller");

router.get("/disponibles/:area_id", camasDisponibles);

module.exports = router;