import { ESTADO_HTTP } from '../../comun/estados-http.ts';
import { esObjeto } from '../../comun/json.ts';
import type { EspacioAccesoPublicoDurable } from '../acceso-publico/durable.ts';
import { COMPATIBILIDAD_CALCULO } from './protocolo-calculo.ts';
import { HUELLA_DEL_PAQUETE } from './protocolo-cursos.ts';

/** La versión se transmite solo entre el Worker y su objeto, para tolerar una rotación por partes. */
const CABECERA_VERSION = 'x-faro-version-de-calculo';
const NOMBRE_OBJETO = 'consultas-v1';
const VIA_PORTAL = ';portal';
type ViaDeCalculo = 'servicio' | 'portal';

export interface EntornoCalculo {
  readonly CF_VERSION_METADATA?: unknown;
  readonly FARO_EPOCA_CALCULO?: unknown;
}

const IDENTIDAD_DE_CALCULO = HUELLA_DEL_PAQUETE ? `v2/${COMPATIBILIDAD_CALCULO}/${HUELLA_DEL_PAQUETE}` : '';

const FORMATO_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
function esIdentificador(value: unknown): value is string {
  return typeof value === 'string' && FORMATO_UUID.test(value);
}

/** La época de instalación es opaca y pública. Sin ella se exige el UUID de despliegue. */
function identidadDeCalculo(entorno: EntornoCalculo): string {
  if (!IDENTIDAD_DE_CALCULO) {
    return '';
  }
  const { FARO_EPOCA_CALCULO: epoca, CF_VERSION_METADATA: metadatos } = entorno;
  if (epoca !== undefined) {
    return esIdentificador(epoca) ? `${IDENTIDAD_DE_CALCULO}/e/${epoca}` : '';
  }
  return esObjeto(metadatos) && esIdentificador(metadatos.id) ? `${IDENTIDAD_DE_CALCULO}/u/${metadatos.id}` : '';
}
function noDisponible(): Response {
  return new Response(null, {
    status: ESTADO_HTTP.noDisponible,
    headers: { 'cache-control': 'no-store' },
  });
}

/** Un solo destino por servicio mantiene los límites del motor compartidos por todas sus rutas. */
export async function delegarCalculo(
  peticion: Request,
  espacio: EspacioAccesoPublicoDurable,
  entorno: EntornoCalculo,
  via: ViaDeCalculo = 'servicio',
): Promise<Response> {
  const identidad = identidadDeCalculo(entorno);
  if (!identidad) {
    return noDisponible();
  }
  const copia = new Request(peticion);
  // La fachada siempre sobrescribe la cabecera recibida. Solo ella puede llamar al binding.
  copia.headers.set(CABECERA_VERSION, via === 'portal' ? identidad + VIA_PORTAL : identidad);
  try {
    const objeto = espacio.get(espacio.idFromName(NOMBRE_OBJETO));
    return await objeto.fetch(copia);
  } catch {
    // Una operación institucional puede haber consumido cuota incluso si se perdió su respuesta.
    return noDisponible();
  }
}

/** El principal usa este envío después de autorizar el portal. El objeto de cálculo solo recibe la petición sin cookies. */
export async function delegarCalculoPortal(
  peticion: Request,
  espacio: EspacioAccesoPublicoDurable,
  entorno: EntornoCalculo,
): Promise<Response> {
  const identidad = identidadDeCalculo(entorno);
  if (!identidad) {
    return noDisponible();
  }
  const copia = new Request(peticion);
  copia.headers.delete('cookie');
  copia.headers.set(CABECERA_VERSION, identidad + VIA_PORTAL);
  try {
    return await espacio.get(espacio.idFromName(NOMBRE_OBJETO)).fetch(copia);
  } catch {
    return noDisponible();
  }
}

/** Preserva URL, método, credenciales y cuerpo de la petición para el mismo manejador de producto. */
export function recibirCalculo(
  peticion: Request,
  entorno: EntornoCalculo,
  atender: (original: Request, via: ViaDeCalculo) => Promise<Response>,
  admitePortal = false,
): Promise<Response> {
  const identidad = identidadDeCalculo(entorno);
  const recibida = peticion.headers.get(CABECERA_VERSION);
  const via = admitePortal && recibida === identidad + VIA_PORTAL ? 'portal' : 'servicio';
  if (!identidad || (via === 'servicio' && recibida !== identidad)) {
    return Promise.resolve(noDisponible());
  }
  const headers = new Headers(peticion.headers);
  headers.delete(CABECERA_VERSION);
  return atender(new Request(peticion, { headers }), via);
}
