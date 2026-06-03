// ============================================================
// FILE: backend/src/services/bedEngine.service.js
// DESCRIPCIÓN: Motor central de lógica de camas (ERP CORE)
// ============================================================

const pool = require("../config/db");

class BedEngine {

  // ============================================================
  // 1. CAMBIAR ESTADO DE CAMA (CON HISTORIAL)
  // ============================================================
  static async changeState({
    cama_id,
    estado_nuevo,
    usuario_id = null,
    motivo = null,
    paciente_id = null
  }) {
    const conn = await pool.getConnection();

    try {
      await conn.beginTransaction();

      const [[cama]] = await conn.query(
        `SELECT * FROM camas WHERE id=? FOR UPDATE`,
        [cama_id]
      );

      if (!cama) throw new Error("Cama no encontrada");

      await conn.query(
        `UPDATE camas
         SET estado=?, paciente_id=?
         WHERE id=?`,
        [estado_nuevo, paciente_id || null, cama_id]
      );

      await conn.query(
        `INSERT INTO historial_camas
         (cama_id, paciente_id, estado_anterior, estado_nuevo, motivo, usuario_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          cama_id,
          paciente_id || null,
          cama.estado,
          estado_nuevo,
          motivo,
          usuario_id
        ]
      );

      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  // ============================================================
  // 2. ASIGNAR PACIENTE A CAMA
  // ============================================================
  static async assignPatient({ cama_id, paciente_id, usuario_id }) {
    return this.changeState({
      cama_id,
      estado_nuevo: "ocupada",
      paciente_id,
      usuario_id,
      motivo: "Asignación de paciente"
    });
  }

  // ============================================================
  // 3. LIBERAR CAMA
  // ============================================================
  static async freeBed({ cama_id, usuario_id }) {
    return this.changeState({
      cama_id,
      estado_nuevo: "disponible",
      paciente_id: null,
      usuario_id,
      motivo: "Liberación de cama"
    });
  }

  // ============================================================
  // 4. RESOLVER SOLICITUDES AUTOMÁTICAMENTE (FIX PROFESIONAL)
  // ============================================================
  static async processPendingRequests(area_id = null) {
    const conn = await pool.getConnection();

    try {
      await conn.beginTransaction();

      // 1. Solicitudes pendientes
      const [solicitudes] = await conn.query(
        `SELECT * FROM solicitudes_cama
         WHERE estado='pendiente'
         ${area_id ? "AND area_id=?" : ""}
         ORDER BY FIELD(prioridad,'critica','alta','media','baja'),
                  fecha_solicitud ASC
         FOR UPDATE`,
        area_id ? [area_id] : []
      );

      if (!solicitudes.length) {
        await conn.commit();
        return;
      }

      // 2. Camas disponibles
      const [camas] = await conn.query(
        `SELECT * FROM camas
         WHERE estado='disponible'
         ${area_id ? "AND area_id=?" : ""}
         FOR UPDATE`,
        area_id ? [area_id] : []
      );

      // 🔥 FIX CLAVE: asignación correcta por área sin índices rotos
      for (const sol of solicitudes) {

        // buscar cama del mismo área
        const cama = camas.find(c => c.area_id === sol.area_id);

        if (!cama) continue;

        // eliminar cama usada para no reutilizarla
        const index = camas.findIndex(c => c.id === cama.id);
        if (index !== -1) camas.splice(index, 1);

        // actualizar solicitud
        await conn.query(
          `UPDATE solicitudes_cama
           SET estado='aprobada',
               cama_id=?,
               asignado_por=1,
               fecha_resolucion=NOW()
           WHERE id=?`,
          [cama.id, sol.id]
        );

        // si tiene paciente
        if (sol.paciente_id) {

          await conn.query(
            `UPDATE camas SET estado='ocupada', paciente_id=? WHERE id=?`,
            [sol.paciente_id, cama.id]
          );

          await conn.query(
            `UPDATE pacientes SET cama_actual_id=? WHERE id=?`,
            [cama.id, sol.paciente_id]
          );

          await conn.query(
            `INSERT INTO historial_camas
             (cama_id, paciente_id, estado_anterior, estado_nuevo, motivo)
             VALUES (?, ?, 'disponible', 'ocupada', 'Auto-asignación por sistema')`,
            [cama.id, sol.paciente_id]
          );

        } else {

          await conn.query(
            `UPDATE camas SET estado='reservada' WHERE id=?`,
            [cama.id]
          );

        }
      }

      await conn.commit();

    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }
}

module.exports = BedEngine;