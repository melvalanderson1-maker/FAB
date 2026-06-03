// ============================================================
// ARCHIVO: backend/src/controllers/alertas.controller.js
// DESCRIPCIÓN: Listar, resolver y crear alertas del sistema
// ============================================================

const pool = require("../config/db");

// ── GET /api/alertas ────────────────────────────────────────
exports.listarAlertas = async (req, res) => {
  try {
    const { resuelta = 0, severidad, tipo, limit = 50 } = req.query;

    let where = [`al.resuelta = ?`];
    let params = [resuelta];

    if (severidad) { where.push(`al.severidad = ?`); params.push(severidad); }
    if (tipo)      { where.push(`al.tipo = ?`);      params.push(tipo); }

    const [alertas] = await pool.query(
      `SELECT
         al.id, al.tipo, al.severidad, al.titulo, al.descripcion,
         al.leida, al.resuelta, al.created_at, al.resuelta_at,
         c.codigo  AS cama_codigo,
         a.nombre  AS area_nombre,
         TIMESTAMPDIFF(MINUTE, al.created_at, NOW()) AS minutos
       FROM alertas al
       LEFT JOIN camas c ON c.id = al.cama_id
       LEFT JOIN areas a ON a.id = al.area_id
       WHERE ${where.join(" AND ")}
       ORDER BY al.created_at DESC
       LIMIT ?`,
      [...params, parseInt(limit)]
    );

    // Conteo sin leer
    const [[{ sin_leer }]] = await pool.query(
      `SELECT COUNT(*) AS sin_leer FROM alertas WHERE resuelta=0 AND leida=0`
    );

    res.json({ ok: true, data: alertas, sin_leer });
  } catch (err) {
    console.error("listarAlertas:", err);
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};

// ── PATCH /api/alertas/:id/resolver ────────────────────────
exports.resolverAlerta = async (req, res) => {
  try {
    await pool.query(
      `UPDATE alertas SET resuelta=1, leida=1, resuelta_at=NOW() WHERE id=?`,
      [req.params.id]
    );
    res.json({ ok: true, message: "Alerta resuelta" });
  } catch (err) {
    console.error("resolverAlerta:", err);
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};

// ── PATCH /api/alertas/:id/leer ────────────────────────────
exports.marcarLeida = async (req, res) => {
  try {
    await pool.query(`UPDATE alertas SET leida=1 WHERE id=?`, [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};

// ── PATCH /api/alertas/leer-todas ──────────────────────────
exports.marcarTodasLeidas = async (req, res) => {
  try {
    await pool.query(`UPDATE alertas SET leida=1 WHERE resuelta=0`);
    res.json({ ok: true, message: "Todas marcadas como leídas" });
  } catch (err) {
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};

// ── POST /api/alertas  (crear alerta manual) ────────────────
exports.crearAlerta = async (req, res) => {
  try {
    const { tipo, severidad, titulo, descripcion, cama_id, area_id, usuario_destino } = req.body;
    if (!titulo || !tipo) return res.status(400).json({ ok: false, message: "Tipo y título son requeridos" });

    const [result] = await pool.query(
      `INSERT INTO alertas (tipo, severidad, titulo, descripcion, cama_id, area_id, usuario_destino)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [tipo, severidad || "info", titulo, descripcion, cama_id || null, area_id || null, usuario_destino || null]
    );
    res.status(201).json({ ok: true, id: result.insertId });
  } catch (err) {
    console.error("crearAlerta:", err);
    res.status(500).json({ ok: false, message: "Error interno" });
  }
};