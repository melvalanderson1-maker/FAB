// ============================================================
// ARCHIVO: backend/src/controllers/dashboard.controller.js
// DESCRIPCIÓN: Controller del Dashboard principal del sistema FAB
// Devuelve KPIs globales, resumen por áreas y alertas recientes
// ============================================================

const pool = require("../config/db");

exports.obtenerDashboard = async (req, res) => {
  try {
    const { hospital_id = 1, area_id } = req.query;

    // ── Helper: añadir condición extra al WHERE ──────────────
    const addCond = (whereSQL, cond) =>
      whereSQL ? `${whereSQL} AND ${cond}` : `WHERE ${cond}`;

    let baseWhere = `WHERE c.activa = 1 AND a.hospital_id = ?`;
    let baseParams = [hospital_id];

    if (area_id) {
      baseWhere = addCond(baseWhere, `c.area_id = ?`);
      baseParams.push(area_id);
    }

    // ── 1. KPIs globales ────────────────────────────────────
    const [[kpis]] = await pool.query(
      `SELECT
         COUNT(*)                              AS total_camas,
         SUM(c.estado = 'disponible')          AS disponibles,
         SUM(c.estado = 'ocupada')             AS ocupadas,
         SUM(c.estado = 'en_limpieza')         AS en_limpieza,
         SUM(c.estado = 'reservada')           AS reservadas,
         SUM(c.estado = 'mantenimiento')       AS mantenimiento,
         ROUND(SUM(c.estado = 'ocupada') / COUNT(*) * 100, 1) AS pct_ocupacion
       FROM camas c
       JOIN areas a ON a.id = c.area_id
       ${baseWhere}`,
      baseParams
    );

    // ── 2. Resumen por áreas ────────────────────────────────
    const [resumenAreas] = await pool.query(
      `SELECT
         a.id,
         a.nombre,
         a.codigo,
         a.color_hex,
         COUNT(c.id)                              AS total,
         SUM(c.estado = 'disponible')             AS disponibles,
         SUM(c.estado = 'ocupada')                AS ocupadas,
         SUM(c.estado = 'en_limpieza')            AS en_limpieza,
         SUM(c.estado = 'reservada')              AS reservadas,
         ROUND(SUM(c.estado='ocupada')/COUNT(c.id)*100,1) AS pct_ocupacion
       FROM areas a
       LEFT JOIN camas c ON c.area_id = a.id AND c.activa = 1
       WHERE a.activo = 1 AND a.hospital_id = ?
       GROUP BY a.id, a.nombre, a.codigo, a.color_hex
       ORDER BY a.nombre`,
      [hospital_id]
    );

    // ── 3. Alertas recientes (últimas 10 no resueltas) ──────
    const [alertas] = await pool.query(
      `SELECT
         al.id,
         al.tipo,
         al.severidad,
         al.titulo,
         al.descripcion,
         al.created_at,
         c.codigo   AS cama_codigo,
         ar.nombre  AS area_nombre,
         TIMESTAMPDIFF(MINUTE, al.created_at, NOW()) AS minutos
       FROM alertas al
       LEFT JOIN camas c  ON c.id  = al.cama_id
       LEFT JOIN areas ar ON ar.id = al.area_id
       WHERE al.resuelta = 0
       ORDER BY al.created_at DESC
       LIMIT 10`
    );

    // ── 4. Ocupación por área (para el donut chart) ─────────
    const [ocupacionChart] = await pool.query(
      `SELECT
         a.nombre,
         a.color_hex,
         ROUND(SUM(c.estado='ocupada')/COUNT(c.id)*100,0) AS pct
       FROM areas a
       JOIN camas c ON c.area_id = a.id AND c.activa = 1
       WHERE a.activo = 1 AND a.hospital_id = ?
       GROUP BY a.id, a.nombre, a.color_hex`,
      [hospital_id]
    );

    res.json({
      ok: true,
      data: {
        kpis,
        resumenAreas,
        alertas,
        ocupacionChart,
      },
    });
  } catch (err) {
    console.error("Error dashboard:", err);
    res.status(500).json({ ok: false, message: "Error interno del servidor" });
  }
};



exports.obtenerMapaCamas = async (req, res) => {

  try {

    const { hospital_id = 1 } = req.query;

    const [rows] = await pool.query(`
        SELECT
            c.id,
            c.codigo,
            c.estado,
            c.area_id,
            c.observaciones,

            a.nombre AS area_nombre,
            a.color_hex,

            p.id AS piso_id,
            p.numero AS piso_numero,
            p.nombre AS piso_nombre,

            pa.nombre AS paciente_nombre,
            pa.dni,
            pa.diagnostico_principal,
            pa.fecha_ingreso,

            sc.motivo AS motivo_clinico,
            sc.fecha_solicitud AS fecha_ingreso_solicitud,


            NOW() AS ultima_actualizacion,

            (
                SELECT px.nombre
                FROM historial_camas hc
                INNER JOIN pacientes px
                    ON px.id = hc.paciente_id
                WHERE hc.cama_id = c.id
                AND hc.fecha_salida IS NOT NULL
                ORDER BY hc.fecha_salida DESC
                LIMIT 1
            ) AS paciente_anterior

        FROM camas c

        INNER JOIN areas a
            ON a.id = c.area_id

        INNER JOIN pisos p
            ON p.id = a.piso_id

        LEFT JOIN pacientes pa
            ON pa.id = c.paciente_id

        LEFT JOIN (
            SELECT
                cama_id,
                motivo,
                fecha_solicitud
            FROM solicitudes_cama sc1
            WHERE sc1.id = (
                SELECT MAX(sc2.id)
                FROM solicitudes_cama sc2
                WHERE sc2.cama_id = sc1.cama_id
                AND sc2.estado = 'aprobada'
            )
        ) sc
        ON sc.cama_id = c.id

        WHERE c.activa = 1
        AND a.hospital_id = ?

        ORDER BY
            p.numero,
            a.nombre,
            c.codigo
        `, [hospital_id]);

    res.json({
      ok:true,
      data:rows
    });

  } catch(error){

    console.error(error);

    res.status(500).json({
      ok:false,
      message:"Error interno"
    });

  }

};