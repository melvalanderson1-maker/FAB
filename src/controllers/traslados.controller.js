// ============================================================
// ARCHIVO: backend/src/controllers/traslados.controller.js
// DESCRIPCIÓN: Solicitar, ejecutar y listar traslados de pacientes
// ============================================================

const pool = require("../config/db");

// ── GET /api/traslados ──────────────────────────────────────
exports.listarTraslados = async (req, res) => {
  try {
    const { estado, page = 1, limit = 20 } = req.query;
    const offset = (page - 1) * limit;

    let where = [`1=1`];
    let params = [];
    if (estado) { where.push(`tr.estado = ?`); params.push(estado); }

    const [traslados] = await pool.query(
      `SELECT
         tr.id, tr.motivo, tr.estado, tr.fecha_solicitud, tr.fecha_ejecucion, tr.observaciones,
         p.nombre   AS paciente_nombre, p.dni,
         co.codigo  AS cama_origen, ao.nombre AS area_origen,
         cd.codigo  AS cama_destino, ad.nombre AS area_destino,
         us.nombre  AS solicitado_por,
         ue.nombre  AS ejecutado_por
       FROM traslados tr
       JOIN pacientes p  ON p.id  = tr.paciente_id
       LEFT JOIN camas co ON co.id = tr.cama_origen_id
       LEFT JOIN areas ao ON ao.id = tr.area_origen_id
       LEFT JOIN camas cd ON cd.id = tr.cama_destino_id
       LEFT JOIN areas ad ON ad.id = tr.area_destino_id
       LEFT JOIN usuarios us ON us.id = tr.solicitado_por
       LEFT JOIN usuarios ue ON ue.id = tr.ejecutado_por
       WHERE ${where.join(" AND ")}
       ORDER BY tr.fecha_solicitud DESC
       LIMIT ? OFFSET ?`,
      [...params, parseInt(limit), parseInt(offset)]
    );

    res.json({ ok: true, data: traslados });
  } catch (err) {
    console.error("listarTraslados:", err);
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};

// ── POST /api/traslados  (solicitar traslado) ───────────────
exports.solicitarTraslado = async (req, res) => {
  try {
    const { paciente_id, cama_destino_id, area_destino_id, motivo } = req.body;
    const solicitado_por = req.user?.id;

    if (!paciente_id || !area_destino_id)
      return res.status(400).json({ ok: false, message: "Paciente y área destino son requeridos" });

    // Obtener cama origen del paciente
    const [[pac]] = await pool.query(
      `SELECT p.cama_actual_id, c.area_id FROM pacientes p
       LEFT JOIN camas c ON c.id = p.cama_actual_id
       WHERE p.id = ?`,
      [paciente_id]
    );

    const [result] = await pool.query(
      `INSERT INTO traslados
         (paciente_id, cama_origen_id, area_origen_id, cama_destino_id, area_destino_id, motivo, solicitado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [paciente_id, pac?.cama_actual_id, pac?.area_id, cama_destino_id || null, area_destino_id, motivo, solicitado_por]
    );

    res.status(201).json({ ok: true, id: result.insertId, message: "Traslado solicitado" });
  } catch (err) {
    console.error("solicitarTraslado:", err);
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};

// ── PATCH /api/traslados/:id/ejecutar ──────────────────────
exports.ejecutarTraslado = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { id } = req.params;
    const { cama_destino_id } = req.body;
    const ejecutado_por = req.user?.id;

    await conn.beginTransaction();

    const [[traslado]] = await conn.query(`SELECT * FROM traslados WHERE id = ?`, [id]);
    if (!traslado || traslado.estado !== "pendiente")
      throw new Error("Traslado no encontrado o ya procesado");

    // Verificar cama destino disponible
    const [[camaDestino]] = await conn.query(
      `SELECT id, estado, area_id FROM camas WHERE id = ?`, [cama_destino_id || traslado.cama_destino_id]
    );
    if (!camaDestino || camaDestino.estado !== "disponible")
      throw new Error("La cama destino no está disponible");

    // Liberar cama origen → en_limpieza
    if (traslado.cama_origen_id) {
      await conn.query(`UPDATE camas SET estado='en_limpieza', paciente_id=NULL WHERE id=?`, [traslado.cama_origen_id]);
    }

    // Ocupar cama destino
    await conn.query(
      `UPDATE camas SET estado='ocupada', paciente_id=? WHERE id=?`,
      [traslado.paciente_id, camaDestino.id]
    );

    // Actualizar paciente
    await conn.query(
      `UPDATE pacientes SET cama_actual_id=? WHERE id=?`,
      [camaDestino.id, traslado.paciente_id]
    );

    // Cerrar traslado
    await conn.query(
      `UPDATE traslados SET estado='completado', cama_destino_id=?, area_destino_id=?,
       ejecutado_por=?, fecha_ejecucion=NOW() WHERE id=?`,
      [camaDestino.id, camaDestino.area_id, ejecutado_por, id]
    );

    await conn.commit();
    res.json({ ok: true, message: "Traslado ejecutado correctamente" });
  } catch (err) {
    await conn.rollback();
    console.error("ejecutarTraslado:", err);
    res.status(500).json({ ok: false, message: err.message || "Error interno" });
  } finally {
    conn.release();
  }
};

// ── PATCH /api/traslados/:id/cancelar ──────────────────────
exports.cancelarTraslado = async (req, res) => {
  try {
    const [[t]] = await pool.query(`SELECT estado FROM traslados WHERE id=?`, [req.params.id]);
    if (!t || t.estado !== "pendiente")
      return res.status(400).json({ ok: false, message: "Solo se pueden cancelar traslados pendientes" });

    await pool.query(`UPDATE traslados SET estado='cancelado' WHERE id=?`, [req.params.id]);
    res.json({ ok: true, message: "Traslado cancelado" });
  } catch (err) {
    console.error("cancelarTraslado:", err);
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};