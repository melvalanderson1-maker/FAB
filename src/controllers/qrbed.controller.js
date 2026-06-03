const pool = require("../config/db");

exports.dashboardQR = async (req, res) => {
  try {

    const [[totales]] = await pool.query(`
    SELECT
        COUNT(*) AS total,
        SUM(estado='disponible') AS disponibles,
        SUM(estado='ocupada') AS ocupadas,
        SUM(estado='reservada') AS reservadas,
        SUM(estado='en_limpieza') AS limpieza,
        SUM(estado='mantenimiento') AS mantenimiento
    FROM camas
    WHERE activa=1
    `);

    const [camas] = await pool.query(`
      SELECT
      c.id,
      c.codigo,
      c.estado,
      c.piso,
      c.pos_x,
      c.pos_y,
      a.nombre area_nombre
      FROM camas c
      LEFT JOIN areas a ON a.id=c.area_id
      WHERE c.activa=1
      ORDER BY c.piso,c.codigo
    `);

    const pisos = {};

    camas.forEach(cama => {

      if (!pisos[cama.piso]) {
        pisos[cama.piso] = [];
      }

      pisos[cama.piso].push(cama);

    });

    res.json({
      ok: true,
      data: {
        totales,
        pisos
      }
    });

  } catch (error) {

    console.error(error);

    res.status(500).json({
      ok:false,
      message:"Error interno"
    });

  }
};