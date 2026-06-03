// ============================================================
// ARCHIVO: backend/src/controllers/camas.controller.js
// DESCRIPCIÓN: CRUD de camas + cambio de estado + mapa visual
// ============================================================

const pool = require("../config/db");

// ── GET /api/camas  (listado con filtros) ───────────────────
exports.listarCamas = async (req, res) => {
  try {
    const { area_id, piso, estado, hospital_id = 1 } = req.query;

    let where = [`c.activa = 1`, `a.hospital_id = ?`];
    let params = [hospital_id];

    if (area_id) { where.push(`c.area_id = ?`);  params.push(area_id); }
    if (piso)    { where.push(`c.piso = ?`);      params.push(piso); }
    if (estado)  { where.push(`c.estado = ?`);    params.push(estado); }

    const whereSQL = `WHERE ${where.join(" AND ")}`;

    const [camas] = await pool.query(
      `SELECT
         c.id, c.codigo, c.estado, c.piso,
         c.tiene_monitor, c.tiene_oxigeno, c.tiene_ventilador,
         c.observaciones, c.ultima_actualizacion,
         c.pos_x, c.pos_y,
         a.nombre  AS area_nombre,
         a.codigo  AS area_codigo,
         a.color_hex,
         p.nombre  AS nombre_paciente,
         p.diagnostico_principal,
         p.prioridad AS prioridad_paciente
       FROM camas c
       JOIN areas a ON a.id = c.area_id
       LEFT JOIN pacientes p ON p.id = c.paciente_id
       ${whereSQL}
       ORDER BY a.nombre, c.codigo`,
      params
    );

    res.json({ ok: true, data: camas });
  } catch (err) {
    console.error("listarCamas:", err);
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};

// ── GET /api/camas/:id  (detalle de una cama) ───────────────
exports.detalleCama = async (req, res) => {
  try {
    const { id } = req.params;

  const [[cama]] = await pool.query(
    `SELECT
        c.*,

        a.nombre AS area_nombre,
        a.codigo AS area_codigo,

        pi.numero AS piso_numero,

        p.nombre AS paciente_nombre,
        p.dni,
        p.diagnostico_principal,
        p.prioridad,
        p.fecha_ingreso,

        sc.motivo AS motivo_clinico,
        sc.fecha_solicitud AS fecha_ingreso_solicitud

    FROM camas c

    JOIN areas a
        ON a.id = c.area_id

    JOIN pisos pi
        ON pi.id = a.piso_id

    LEFT JOIN pacientes p
        ON p.id = c.paciente_id

    LEFT JOIN solicitudes_cama sc
        ON sc.cama_id = c.id
        AND sc.estado = 'aprobada'

    WHERE c.id = ?

    ORDER BY sc.fecha_resolucion DESC
    LIMIT 1`,
    [id]
  );
    if (!cama) return res.status(404).json({ ok: false, message: "Cama no encontrada" });

    // Últimos 5 cambios de estado
    const [historial] = await pool.query(
      `SELECT
         hc.estado_anterior, hc.estado_nuevo, hc.motivo, hc.created_at,
         u.nombre AS usuario
       FROM historial_camas hc
       LEFT JOIN usuarios u ON u.id = hc.usuario_id
       WHERE hc.cama_id = ?
       ORDER BY hc.created_at DESC
       LIMIT 5`,
      [id]
    );

    res.json({ ok: true, data: { cama, historial } });
  } catch (err) {
    console.error("detalleCama:", err);
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};

// ── PATCH /api/camas/:id/estado  (cambiar estado) ──────────
exports.cambiarEstado = async (req, res) => {
  const conn = await pool.getConnection();

  try {
    const { id } = req.params;
    const { estado, motivo, paciente_id } = req.body;
    const usuario_id = req.user?.id;

    if (!usuario_id) {
      return res.status(401).json({ ok: false, message: "No autorizado" });
    }

    const estadosValidos = [
      "disponible",
      "ocupada",
      "en_limpieza",
      "reservada",
      "mantenimiento"
    ];

    if (!estadosValidos.includes(estado)) {
      return res.status(400).json({ ok: false, message: "Estado inválido" });
    }

    await conn.beginTransaction();

    // 1. Obtener estado actual
    const [[camaActual]] = await conn.query(
      `SELECT estado, paciente_id FROM camas WHERE id = ?`,
      [id]
    );

    if (!camaActual) {
      await conn.rollback();
      return res.status(404).json({ ok: false, message: "Cama no encontrada" });
    }

    // 2. 🔥 REGLA CLÍNICA (IMPORTANTE)
    // No puedes pasar de ocupada → disponible sin motivo
    if (
      camaActual.estado === "ocupada" &&
      estado === "disponible" &&
      !motivo
    ) {
      await conn.rollback();
      return res.status(400).json({
        ok: false,
        message: "Debe registrar motivo clínico para liberar cama ocupada"
      });
    }

    // 3. Actualizar cama
    await conn.query(
      `UPDATE camas
       SET estado = ?,
           paciente_id = ?,
           ultima_actualizacion = NOW()
       WHERE id = ?`,
      [
        estado,
        estado === "disponible"
          ? null
          : (paciente_id ?? camaActual.paciente_id),
        id
      ]
    );

    // 4. Guardar historial CON usuario (AUDITORÍA REAL)
    await conn.query(
      `INSERT INTO historial_camas
       (cama_id, paciente_id, estado_anterior, estado_nuevo, motivo, usuario_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        id,
        paciente_id ?? camaActual.paciente_id,
        camaActual.estado,
        estado,
        motivo || "sin motivo",
        usuario_id
      ]
    );

    // 5. 🔔 ALERTAS CORREGIDAS
    if (estado === "en_limpieza") {
      const [[info]] = await conn.query(
        `SELECT c.codigo, a.id AS area_id
         FROM camas c
         JOIN areas a ON a.id = c.area_id
         WHERE c.id = ?`,
        [id]
      );

      await conn.query(
        `INSERT INTO alertas
         (tipo, severidad, titulo, descripcion, cama_id, area_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          "cama_lista",
          "info",
          `Cama ${info.codigo} en limpieza`,
          `La cama pasó a estado de limpieza`,
          id,
          info.area_id
        ]
      );
    }

    await conn.commit();


    // 🔥 AUTO-ASIGNACIÓN CUANDO UNA CAMA QUEDA DISPONIBLE
    const BedEngine = require("../services/bedEngine.service");

    // 🚀 REINTENTO GLOBAL (OBLIGATORIO)
    await BedEngine.processPendingRequests();


    
    res.json({
      ok: true,
      message: "Estado actualizado correctamente",
      usuario_id
    });

  } catch (err) {
    await conn.rollback();
    console.error("cambiarEstado:", err);

    res.status(500).json({
      ok: false,
      message: "Error interno"
    });

  } finally {
    conn.release();
  }
};

// ── POST /api/camas  (crear nueva cama) ─────────────────────
exports.crearCama = async (req, res) => {
  try {
    const { codigo, area_id, piso, tiene_monitor, tiene_oxigeno, tiene_ventilador, observaciones } = req.body;

    if (!codigo || !area_id) return res.status(400).json({ ok: false, message: "Código y área son requeridos" });

    const [result] = await pool.query(
      `INSERT INTO camas (codigo, area_id, piso, tiene_monitor, tiene_oxigeno, tiene_ventilador, observaciones)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [codigo, area_id, piso, tiene_monitor ? 1 : 0, tiene_oxigeno ? 1 : 0, tiene_ventilador ? 1 : 0, observaciones]
    );

    res.status(201).json({ ok: true, id: result.insertId, message: "Cama creada correctamente" });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY")
      return res.status(409).json({ ok: false, message: "Ya existe una cama con ese código" });
    console.error("crearCama:", err);
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};

// ── GET /api/camas/mapa  (datos para el mapa visual por piso) ──
exports.mapaCamas = async (req, res) => {
  try {
    const { piso, hospital_id = 1 } = req.query;

    let where = [`a.hospital_id = ?`, `c.activa = 1`];
    let params = [hospital_id];
    if (piso) { where.push(`c.piso = ?`); params.push(piso); }

    const [camas] = await pool.query(
      `SELECT
         c.id, c.codigo, c.estado, c.pos_x, c.pos_y, c.piso,
         a.nombre AS area_nombre, a.codigo AS area_codigo, a.color_hex
       FROM camas c
       JOIN areas a ON a.id = c.area_id
       WHERE ${where.join(" AND ")}
       ORDER BY c.piso, a.nombre, c.codigo`,
      params
    );

    // Agrupar por área para el mapa
    const areas = {};
    camas.forEach((c) => {
      if (!areas[c.area_codigo]) {
        areas[c.area_codigo] = { nombre: c.area_nombre, color: c.color_hex, camas: [] };
      }
      areas[c.area_codigo].camas.push(c);
    });

    res.json({ ok: true, data: { camas, areas } });
  } catch (err) {
    console.error("mapaCamas:", err);
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};