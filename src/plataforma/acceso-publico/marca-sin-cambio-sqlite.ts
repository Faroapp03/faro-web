/** Acuse de la última reserva sin despliegue. Una reserva antigua nunca vuelve a abrirse. */
import type { ReferenciaActivacion } from '../../administracion/activacion.ts';
import type { SqlAccesoPublico } from './sqlite.ts';

export function prepararMarcaSinCambio(sql: SqlAccesoPublico): void {
  sql.ejecutar(`CREATE TABLE IF NOT EXISTS administracion_sin_cambio (
    id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL CHECK(revision>0), solicitud TEXT NOT NULL,
    run TEXT NOT NULL, documento TEXT NOT NULL) STRICT`);
}

export function sinCambioRegistrado(sql: SqlAccesoPublico, solicitud: ReferenciaActivacion) {
  if (!sql.filas("SELECT name FROM sqlite_master WHERE type='table' AND name='administracion_sin_cambio'").length) {
    return null;
  }
  return (
    sql.filas(
      'SELECT documento FROM administracion_sin_cambio WHERE id=1 AND revision=? AND solicitud=? AND run=?',
      solicitud.revisionReserva,
      solicitud.solicitudId,
      solicitud.runId,
    )[0] ?? null
  );
}
