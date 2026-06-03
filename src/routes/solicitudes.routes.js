const express = require("express");
const router = express.Router();

const ctrl = require("../controllers/solicitudes.controller");

// CRUD
router.get("/", ctrl.listarSolicitudes);
router.post("/", ctrl.crearSolicitud);

// acciones
router.patch("/:id/aprobar", ctrl.aprobarSolicitud);
router.patch("/:id/rechazar", ctrl.rechazarSolicitud);

// 🔥 NUEVO: obtener siguiente en cola
router.get("/cola/:area_id", ctrl.obtenerSiguienteEnCola);

module.exports = router;