// ============================================================
// ARCHIVO: backend/src/controllers/solicitudes.controller.js
// DESCRIPCIÓN: Solicitudes de cama (pedir → aprobar → asignar)
// ============================================================

const pool = require("../config/db");

const BedEngine = require("../services/bedEngine.service");



// ── GET /api/solicitudes ────────────────────────────────────
exports.listarSolicitudes = async (req, res) => {
  try {
    const { estado, area_id } = req.query;

    let where = [`1=1`];
    let params = [];

    if (estado) {
      where.push(`sc.estado = ?`);
      params.push(estado);
    }

    if (area_id) {
      where.push(`sc.area_id = ?`);
      params.push(area_id);
    }

    const [data] = await pool.query(
      `
      SELECT 
        sc.*,
        p.nombre AS paciente_nombre,
        a.nombre AS area_nombre,
        c.codigo AS cama_codigo
      FROM solicitudes_cama sc
      LEFT JOIN pacientes p ON p.id = sc.paciente_id
      LEFT JOIN areas a ON a.id = sc.area_id
      LEFT JOIN camas c ON c.id = sc.cama_id
      WHERE ${where.join(" AND ")}
      ORDER BY 
        FIELD(sc.prioridad,'critica','alta','media','baja'),
        sc.fecha_solicitud ASC
      `,
      params
    );

    res.json({ ok: true, data });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false });
  }
};

// ── POST /api/solicitudes ───────────────────────────────────
exports.crearSolicitud = async (req, res) => {
  try {
    const { paciente_id, area_id, prioridad, motivo } = req.body;
    const solicitado_por = req.user?.id;

    const [result] = await pool.query(
      `INSERT INTO solicitudes_cama (paciente_id, area_id, prioridad, motivo, solicitado_por)
       VALUES (?, ?, ?, ?, ?)`,
      [paciente_id || null, area_id, prioridad || "media", motivo, solicitado_por]
    );

    // 🔥 AUTO PROCESA
    // 🔥 AUTO PROCESA (GLOBAL - IMPORTANTE)
    await BedEngine.processPendingRequests();

    res.status(201).json({
      ok: true,
      id: result.insertId,
      message: "Solicitud creada y procesada"
    });

  } catch (err) {
    console.error("crearSolicitud:", err);
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};

exports.obtenerSiguienteEnCola = async (req, res) => {
  try {
    const { area_id } = req.params;

    const [sol] = await pool.query(
      `
      SELECT *
      FROM solicitudes_cama
      WHERE estado='pendiente' AND area_id=?
      ORDER BY 
        FIELD(prioridad,'critica','alta','media','baja'),
        fecha_solicitud ASC
      LIMIT 1
      `,
      [area_id]
    );

    res.json({ ok: true, data: sol[0] || null });
  } catch (err) {
    res.status(500).json({ ok: false });
  }
};

// ── PATCH /api/solicitudes/:id/aprobar ─────────────────────
exports.aprobarSolicitud = async (req, res) => {
  const conn = await pool.getConnection();

  try {
    const { id } = req.params;
    const { cama_id } = req.body;

    await conn.beginTransaction();

    const [[sol]] = await conn.query(
      `SELECT * FROM solicitudes_cama WHERE id=? FOR UPDATE`,
      [id]
    );


    await BedEngine.processPendingRequests();
    
    if (!sol || sol.estado !== "pendiente") {
      throw new Error("Solicitud inválida");
    }

    const [[cama]] = await conn.query(
      `SELECT * FROM camas WHERE id=? FOR UPDATE`,
      [cama_id]
    );

    if (!cama || cama.estado !== "disponible") {
      throw new Error("Cama no disponible");
    }

    // actualizar solicitud
    await conn.query(
      `
      UPDATE solicitudes_cama
      SET estado='aprobada',
          cama_id=?,
          asignado_por=?,
          fecha_resolucion=NOW()
      WHERE id=?
      `,
      [cama_id, req.user.id, id]
    );

    // asignación paciente
    if (sol.paciente_id) {
      await conn.query(
        `UPDATE camas SET estado='ocupada', paciente_id=? WHERE id=?`,
        [sol.paciente_id, cama_id]
      );

      await conn.query(
        `UPDATE pacientes SET cama_actual_id=? WHERE id=?`,
        [cama_id, sol.paciente_id]
      );

      await conn.query(
        `
        INSERT INTO historial_camas
        (cama_id, paciente_id, estado_anterior, estado_nuevo, motivo, usuario_id)
        VALUES (?, ?, 'disponible', 'ocupada', 'Asignación por solicitud', ?)
        `,
        [cama_id, sol.paciente_id, req.user.id]
      );
    } else {
      await conn.query(
        `UPDATE camas SET estado='reservada' WHERE id=?`,
        [cama_id]
      );
    }

    await conn.commit();

    // 🔥 AUTO ASIGNAR SIGUIENTE
    await intentarAutoAsignar(sol.area_id);

    res.json({ ok: true });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ ok: false, message: err.message });
  } finally {
    conn.release();
  }
};

// ── PATCH /api/solicitudes/:id/rechazar ────────────────────
exports.rechazarSolicitud = async (req, res) => {
  try {
    const { observaciones } = req.body;
    await pool.query(
      `UPDATE solicitudes_cama SET estado='rechazada', observaciones=?, fecha_resolucion=NOW()
       WHERE id=? AND estado='pendiente'`,
      [observaciones, req.params.id]
    );
    res.json({ ok: true, message: "Solicitud rechazada" });
  } catch (err) {
    console.error("rechazarSolicitud:", err);
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};



// GET /api/camas/disponibles/:area_id
exports.camasDisponibles = async (req, res) => {
  try {
    const { area_id } = req.params;

    const [data] = await pool.query(
      `
      SELECT id, codigo, estado, area_id
      FROM camas
      WHERE estado='disponible' AND area_id=?
      ORDER BY id ASC
      `,
      [area_id]
    );

    res.json({ ok: true, data });
  } catch (err) {
    res.status(500).json({ ok: false });
  }
};