/** Puerto interno de consulta de reserva sobre la autoridad SQLite existente. */
import { leerSolicitudActivacion, type SolicitudActivacion } from '../../administracion/activacion.ts';
import type { IdentidadEjecucionGitHub } from '../../administracion/oidc-github.ts';
import { leerReferenciaTrabajo, type ReferenciaTrabajo } from '../../administracion/trabajos.ts';
import { AlmacenSesionAvisosSqlite } from './avisos-destino-durable.ts';
import {
  autorizarComprobacionReservaSqlite,
  leerProgresoIntermedioSqlite,
  registrarPasoIntermedioSqlite,
} from './progreso-ranuras-sqlite.ts';
import {
  confirmarSinCambioSqlite,
  esComprobacionSinCambio,
  prepararAnclasRanurasSqlite,
  reservarConAnclaSqlite,
} from './reserva-ranuras-sqlite.ts';

/** Añade exclusivamente la comprobación privada; no cambia las operaciones anteriores. */
export class AlmacenSesionRanurasSqlite extends AlmacenSesionAvisosSqlite {
  private readonly puente: { pin: unknown; metadata: unknown } | undefined;

  constructor(
    sql: ConstructorParameters<typeof AlmacenSesionAvisosSqlite>[0],
    opciones: ConstructorParameters<typeof AlmacenSesionAvisosSqlite>[1],
    puente?: { pin: unknown; metadata: unknown },
  ) {
    super(sql, opciones);
    this.puente = puente;
  }

  async reservarRanuras(solicitud: SolicitudActivacion, identidad: IdentidadEjecucionGitHub, ancla: unknown) {
    const comprobada = leerSolicitudActivacion(solicitud);
    return this.conTrabajos((ahora) => {
      prepararAnclasRanurasSqlite(this.sql);
      const resolver = esComprobacionSinCambio(ancla) ? confirmarSinCambioSqlite : reservarConAnclaSqlite;
      return resolver(this.sql, comprobada, ancla, {
        identidad,
        ahora,
        ...(this.puente ? { puente: this.puente } : {}),
      });
    });
  }
  async leerRanuras(solicitud: ReferenciaTrabajo, identidad: IdentidadEjecucionGitHub) {
    const referencia = leerReferenciaTrabajo(solicitud);
    return this.conTrabajos((ahora) => leerProgresoIntermedioSqlite(this.sql, referencia, identidad, ahora));
  }
  async pasoRanuras(
    solicitud: ReferenciaTrabajo,
    identidad: IdentidadEjecucionGitHub,
    paso: unknown,
    revision: number,
  ) {
    const referencia = leerReferenciaTrabajo(solicitud);
    return this.conTrabajos((ahora) =>
      registrarPasoIntermedioSqlite(this.sql, referencia, paso, { identidad, ahora, revisionEsperada: revision }),
    );
  }
  async autorizarComprobacionReserva(solicitud: ReferenciaTrabajo, identidad: IdentidadEjecucionGitHub) {
    const referencia = leerReferenciaTrabajo(solicitud);
    return this.conTrabajos((ahora) => autorizarComprobacionReservaSqlite(this.sql, referencia, identidad, ahora));
  }
}
