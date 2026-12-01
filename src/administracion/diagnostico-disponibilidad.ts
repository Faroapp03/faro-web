/** Diagnóstico del panel y mantenimiento. Solo admite causas tipificadas, sin campos de la petición o del error original. */
import { ESTADO_HTTP } from '../comun/estados-http.ts';

const CAUSAS_REGISTRO = [
  'plazo-registro',
  'plazo-lectura-registro',
  'solicitud-registro-invalida',
  'transporte-registro',
  'rechazo-registro',
  'respuesta-registro-invalida',
] as const;
export type CausaRegistro = (typeof CAUSAS_REGISTRO)[number];
const CAUSAS = [
  ...CAUSAS_REGISTRO,
  'capacidad-no-montada',
  'datos-sin-observacion',
  'metadata-version-invalida',
  'manifiesto-no-disponible',
  'montaje-fallido',
  'inesperado',
] as const;
export type CausaDisponibilidad = (typeof CAUSAS)[number];
const VOCABULARIO: ReadonlySet<string> = new Set(CAUSAS);
type Operacion =
  | 'mantenimiento-resultado'
  | 'mantenimiento-inicio'
  | 'mantenimiento-reserva'
  | 'mantenimiento-activacion'
  | 'mantenimiento-construccion'
  | 'mantenimiento-montaje'
  | 'panel'
  | 'panel-avisos'
  | 'panel-montaje';

export class FalloDisponibilidad extends Error {
  readonly causa: CausaDisponibilidad;
  constructor(causa: CausaDisponibilidad, mensaje?: string) {
    super(mensaje);
    this.causa = causa;
  }
}

/** En el registro de la invocación. Conserva íntegro el contrato HTTP, incluso en los fallos de escritura incierta. */
export function registrar503(
  operacion: Operacion,
  respuesta: Response,
  fallo?: unknown,
  predeterminada: CausaDisponibilidad = 'inesperado',
): Response {
  if (respuesta.status === ESTADO_HTTP.noDisponible) {
    const candidata = fallo instanceof FalloDisponibilidad ? fallo.causa : predeterminada;
    const causa = VOCABULARIO.has(candidata) ? candidata : 'inesperado';
    console.warn(JSON.stringify({ suceso: '503-aplicacion', operacion, causa }));
  }
  return respuesta;
}
