// ============================================================
// ARCHIVO: backend/src/controllers/pacientes.controller.js
// DESCRIPCIÓN: CRUD de pacientes + dar de alta + historial
// ============================================================

const pool = require("../config/db");

// ── GET /api/pacientes ──────────────────────────────────────
exports.listarPacientes = async (req, res) => {
  try {
    const { estado, area_id, buscar, page = 1, limit = 20 } = req.query;
    const offset = (page - 1) * limit;

    let where = [`1=1`];
    let params = [];

    if (estado)  { where.push(`p.estado_hospitalizacion = ?`); params.push(estado); }
    if (area_id) { where.push(`a.id = ?`);                     params.push(area_id); }
    if (buscar)  { where.push(`(p.nombre LIKE ? OR p.dni LIKE ?)`); params.push(`%${buscar}%`, `%${buscar}%`); }

    const whereSQL = `WHERE ${where.join(" AND ")}`;

    const [[{ total }]] = await pool.query(
      `SELECT COUNT(*) AS total FROM pacientes p
       LEFT JOIN camas c ON c.id = p.cama_actual_id
       LEFT JOIN areas a ON a.id = c.area_id
       ${whereSQL}`,
      params
    );

    const [pacientes] = await pool.query(
      `SELECT
         p.id, p.nombre, p.dni, p.prioridad, p.estado_hospitalizacion,
         p.diagnostico_principal, p.fecha_ingreso, p.fecha_alta,
         c.codigo AS cama_codigo,
         a.nombre AS area_nombre
       FROM pacientes p
       LEFT JOIN camas c ON c.id = p.cama_actual_id
       LEFT JOIN areas a ON a.id = c.area_id
       ${whereSQL}
       ORDER BY p.fecha_ingreso DESC
       LIMIT ? OFFSET ?`,
      [...params, parseInt(limit), parseInt(offset)]
    );

    res.json({ ok: true, data: pacientes, total, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) {
    console.error("listarPacientes:", err);
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};

// ── GET /api/pacientes/:id ──────────────────────────────────
exports.detallePaciente = async (req, res) => {
  try {
    const [[paciente]] = await pool.query(
      `SELECT p.*, c.codigo AS cama_codigo, a.nombre AS area_nombre
       FROM pacientes p
       LEFT JOIN camas c ON c.id = p.cama_actual_id
       LEFT JOIN areas a ON a.id = c.area_id
       WHERE p.id = ?`,
      [req.params.id]
    );
    if (!paciente) return res.status(404).json({ ok: false, message: "Paciente no encontrado" });

    const [historialCamas] = await pool.query(
      `SELECT hc.estado_anterior, hc.estado_nuevo, hc.motivo, hc.created_at,
              c.codigo AS cama, a.nombre AS area, u.nombre AS usuario
       FROM historial_camas hc
       JOIN camas c ON c.id = hc.cama_id
       JOIN areas a ON a.id = c.area_id
       LEFT JOIN usuarios u ON u.id = hc.usuario_id
       WHERE hc.paciente_id = ?
       ORDER BY hc.created_at DESC`,
      [req.params.id]
    );

    res.json({ ok: true, data: { paciente, historialCamas } });
  } catch (err) {
    console.error("detallePaciente:", err);
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};

// ── POST /api/pacientes  (crear paciente + asignar cama) ────
exports.crearPaciente = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const {
      nombre, dni, fecha_nacimiento, genero,
      telefono, contacto_emergencia, telefono_emergencia,
      diagnostico_principal, prioridad, cama_id
    } = req.body;

    if (!nombre) return res.status(400).json({ ok: false, message: "El nombre es requerido" });

    await conn.beginTransaction();

    // Verificar cama disponible si se indicó
    if (cama_id) {
      const [[cama]] = await conn.query(`SELECT estado FROM camas WHERE id = ?`, [cama_id]);
      if (!cama || cama.estado !== "disponible")
        throw new Error("La cama seleccionada no está disponible");
    }

    const [result] = await conn.query(
      `INSERT INTO pacientes
         (nombre, dni, fecha_nacimiento, genero, telefono,
          contacto_emergencia, telefono_emergencia,
          diagnostico_principal, prioridad, cama_actual_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [nombre, dni, fecha_nacimiento, genero, telefono,
       contacto_emergencia, telefono_emergencia,
       diagnostico_principal, prioridad || "media", cama_id || null]
    );

    const pacienteId = result.insertId;

    // Ocupar la cama
    if (cama_id) {
      await conn.query(
        `UPDATE camas SET estado = 'ocupada', paciente_id = ? WHERE id = ?`,
        [pacienteId, cama_id]
      );
      await conn.query(
        `INSERT INTO historial_camas (cama_id, paciente_id, estado_anterior, estado_nuevo, motivo, usuario_id)
         VALUES (?, ?, 'disponible', 'ocupada', 'Ingreso de paciente', ?)`,
        [cama_id, pacienteId, req.user?.id]
      );
    }

    await conn.commit();
    res.status(201).json({ ok: true, id: pacienteId, message: "Paciente creado correctamente" });
  } catch (err) {
    await conn.rollback();
    console.error("crearPaciente:", err);
    res.status(500).json({ ok: false, message: err.message || "Error interno" });
  } finally {
    conn.release();
  }
};

// ── PATCH /api/pacientes/:id/alta  (dar de alta) ───────────
exports.darDeAlta = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { id } = req.params;
    const { motivo } = req.body;

    await conn.beginTransaction();

    const [[paciente]] = await conn.query(
      `SELECT p.id, p.cama_actual_id FROM pacientes p WHERE p.id = ?`, [id]
    );
    if (!paciente) throw new Error("Paciente no encontrado");

    // Liberar la cama
    if (paciente.cama_actual_id) {
      await conn.query(
        `UPDATE camas SET estado = 'en_limpieza', paciente_id = NULL WHERE id = ?`,
        [paciente.cama_actual_id]
      );
      await conn.query(
        `INSERT INTO historial_camas (cama_id, paciente_id, estado_anterior, estado_nuevo, motivo, usuario_id)
         VALUES (?, ?, 'ocupada', 'en_limpieza', ?, ?)`,
        [paciente.cama_actual_id, id, motivo || "Alta médica", req.user?.id]
      );
      // Alerta: paciente dado de alta
      await conn.query(
        `INSERT INTO alertas (tipo, severidad, titulo, descripcion, cama_id)
         VALUES ('paciente_alta', 'info', 'Paciente dado de alta', ?, ?)`,
        [motivo || "Alta médica", paciente.cama_actual_id]
      );
    }

    // Actualizar estado del paciente
    await conn.query(
      `UPDATE pacientes SET estado_hospitalizacion = 'alta', cama_actual_id = NULL, fecha_alta = NOW()
       WHERE id = ?`,
      [id]
    );

    await conn.commit();
    res.json({ ok: true, message: "Paciente dado de alta correctamente" });
  } catch (err) {
    await conn.rollback();
    console.error("darDeAlta:", err);
    res.status(500).json({ ok: false, message: err.message || "Error interno" });
  } finally {
    conn.release();
  }
};

// ── PUT /api/pacientes/:id ──────────────────────────────────
exports.actualizarPaciente = async (req, res) => {
  try {
    const { nombre, diagnostico_principal, prioridad, telefono, contacto_emergencia } = req.body;
    await pool.query(
      `UPDATE pacientes SET nombre=?, diagnostico_principal=?, prioridad=?, telefono=?, contacto_emergencia=?
       WHERE id = ?`,
      [nombre, diagnostico_principal, prioridad, telefono, contacto_emergencia, req.params.id]
    );
    res.json({ ok: true, message: "Paciente actualizado" });
  } catch (err) {
    console.error("actualizarPaciente:", err);
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};