import { esObjeto } from '../comun/json.ts';
import type { IdentidadEjecucionGitHub } from './oidc-github.ts';

export interface SolicitudComprobacionReserva {
  readonly solicitudId: string;
  readonly revisionReserva: number;
}

export interface AutorizacionComprobacionReserva {
  readonly versionIdPrincipal: string;
  readonly versionIdCursos: string;
  readonly huellaPaquete: string;
  readonly sha256ManifiestoPaquete: string;
  readonly sha256Artefacto: string;
}

export type AutorizarComprobacionReserva = (
  solicitud: SolicitudComprobacionReserva,
  identidad: IdentidadEjecucionGitHub,
) => Promise<AutorizacionComprobacionReserva | null>;

/** El puerto recibe solo los datos obtenidos de la autoridad después de autenticar la ejecución. */
export type PuertoComprobacionReserva = (
  autorizacion: AutorizacionComprobacionReserva,
  senal: AbortSignal,
) => Promise<boolean>;

export const ID_COMPROBACION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const SHA = /^[0-9a-f]{64}$/u;
const PAQUETE = /^[0-9a-f]{16}$/u;
const CAMPOS = 'huellaPaquete,sha256Artefacto,sha256ManifiestoPaquete,versionIdCursos,versionIdPrincipal';

export function esAutorizacionComprobacionReserva(valor: unknown): valor is AutorizacionComprobacionReserva {
  return (
    esObjeto(valor) &&
    Object.keys(valor).sort().join(',') === CAMPOS &&
    typeof valor.versionIdPrincipal === 'string' &&
    ID_COMPROBACION.test(valor.versionIdPrincipal) &&
    typeof valor.versionIdCursos === 'string' &&
    ID_COMPROBACION.test(valor.versionIdCursos) &&
    typeof valor.sha256Artefacto === 'string' &&
    SHA.test(valor.sha256Artefacto) &&
    typeof valor.sha256ManifiestoPaquete === 'string' &&
    SHA.test(valor.sha256ManifiestoPaquete) &&
    typeof valor.huellaPaquete === 'string' &&
    PAQUETE.test(valor.huellaPaquete) &&
    valor.sha256ManifiestoPaquete.startsWith(valor.huellaPaquete)
  );
}

export function mismaAutorizacionReserva(
  actual: AutorizacionComprobacionReserva | null,
  previa: AutorizacionComprobacionReserva,
): boolean {
  return (
    actual !== null &&
    actual.versionIdPrincipal === previa.versionIdPrincipal &&
    actual.versionIdCursos === previa.versionIdCursos &&
    actual.huellaPaquete === previa.huellaPaquete &&
    actual.sha256ManifiestoPaquete === previa.sha256ManifiestoPaquete &&
    actual.sha256Artefacto === previa.sha256Artefacto
  );
}
