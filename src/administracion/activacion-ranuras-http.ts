/** Operaciones OIDC cerradas de reserva y progreso de dos ranuras sobre la autoridad existente. */
import { esObjeto } from '../comun/json.ts';
import { leerSolicitudActivacion, type SolicitudActivacion } from './activacion.ts';
import type { IdentidadEjecucionGitHub } from './oidc-github.ts';
import { exigirTrabajo, leerReferenciaTrabajo, objetoTrabajo, type ReferenciaTrabajo } from './trabajos.ts';

export type OperacionRanuras =
  | { operacion: 'reservar-ranuras'; solicitud: SolicitudActivacion; ancla: unknown }
  | { operacion: 'leer-ranuras'; solicitud: ReferenciaTrabajo }
  | { operacion: 'paso-ranuras'; solicitud: ReferenciaTrabajo; paso: unknown; revision: number };
export interface AlmacenRanuras {
  reservarRanuras(
    solicitud: SolicitudActivacion,
    identidad: IdentidadEjecucionGitHub,
    ancla: unknown,
  ): Promise<unknown>;
  leerRanuras(solicitud: ReferenciaTrabajo, identidad: IdentidadEjecucionGitHub): Promise<unknown>;
  pasoRanuras(
    solicitud: ReferenciaTrabajo,
    identidad: IdentidadEjecucionGitHub,
    paso: unknown,
    revision: number,
  ): Promise<unknown>;
}
export function leerOperacionRanuras(entrada: unknown): OperacionRanuras | null {
  if (entrada === null || typeof entrada !== 'object') {
    return null;
  }
  const operacion = Object.getOwnPropertyDescriptor(entrada, 'operacion')?.value;
  if (operacion === 'reservar-ranuras') {
    const o = objetoTrabajo(entrada, 'ancla,operacion,solicitud');
    return { operacion, solicitud: leerSolicitudActivacion(o.solicitud), ancla: o.ancla };
  }
  if (operacion === 'leer-ranuras') {
    const o = objetoTrabajo(entrada, 'operacion,solicitud');
    return { operacion, solicitud: leerReferenciaTrabajo(o.solicitud) };
  }
  if (operacion === 'paso-ranuras') {
    const o = objetoTrabajo(entrada, 'operacion,paso,revision,solicitud');
    exigirTrabajo(typeof o.revision === 'number' && Number.isSafeInteger(o.revision) && o.revision >= 0);
    return { operacion, solicitud: leerReferenciaTrabajo(o.solicitud), paso: o.paso, revision: o.revision };
  }
  return null;
}
export async function ejecutarOperacionRanuras(
  almacen: unknown,
  operacion: OperacionRanuras,
  identidad: IdentidadEjecucionGitHub,
) {
  exigirTrabajo(almacen !== null && typeof almacen === 'object');
  const a = almacen as Partial<AlmacenRanuras>;
  if (operacion.operacion === 'reservar-ranuras') {
    exigirTrabajo(
      (identidad.runAttempt === '1' || (esObjeto(operacion.ancla) && operacion.ancla.tipo === 'sin-cambio')) &&
        identidad.runId === operacion.solicitud.runId &&
        typeof a.reservarRanuras === 'function',
    );
    return a.reservarRanuras(operacion.solicitud, identidad, operacion.ancla);
  }
  if (operacion.operacion === 'leer-ranuras') {
    exigirTrabajo(typeof a.leerRanuras === 'function');
    return { estado: 'leido', ranuras: await a.leerRanuras(operacion.solicitud, identidad) };
  }
  exigirTrabajo(typeof a.pasoRanuras === 'function');
  return a.pasoRanuras(operacion.solicitud, identidad, operacion.paso, operacion.revision);
}
