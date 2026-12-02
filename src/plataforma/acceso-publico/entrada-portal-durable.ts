/** Transporte privado versionado para la entrada del portal, sobre la misma autoridad que conserva cuota y sesión. */
import { ESTADO_HTTP } from '../../comun/estados-http.ts';
import { RUTA_ENTRADA_PORTAL, responderEntradaPortal } from '../entrada-del-portal.ts';
import type { EspacioAccesoPublicoDurable } from './durable.ts';
import { PLAZO_CLIENTE_MS } from './durable-limites.ts';
import type { ProgramadorAlarmaDurable } from './mantenimiento-durable.ts';
import { registrarSesionPortal } from './sesion-portal-durable.ts';
import type { AlmacenSesionPortalSqlite } from './sesion-portal-sqlite.ts';
import type { AlmacenSesionRecorridoSqlite } from './sesion-recorrido-sqlite.ts';

export const NOMBRE_DEL_REGISTRO = 'registro-publico-v1';
export const ORIGEN_DEL_REGISTRO = 'https://registro-socios.invalid';
export const RUTA_ENTRADA_DURABLE = '/portal/entrada-v1';

const CABECERA_ORIGEN_PORTAL = 'x-faro-origen-del-portal';
const CABECERA_EPOCA_PORTAL = 'x-faro-epoca-del-portal';
const CABECERAS_DEL_FORMULARIO = ['origin', 'sec-fetch-site', 'cf-connecting-ip', 'content-type'];
const MILISEGUNDOS = 1000;
type PeticionConFlujo = RequestInit & { duplex: 'half' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

interface EntornoEntradaPortal {
  readonly FARO_EPOCA_CALCULO?: unknown;
  readonly FARO_CLAVE_GENERAL?: unknown;
  readonly FARO_SESION_PORTAL?: unknown;
  readonly FARO_LIMITE_PORTAL?: unknown;
}

export function epocaDeEntradaPortal(entorno: EntornoEntradaPortal): string | null {
  const valor = entorno.FARO_EPOCA_CALCULO;
  return typeof valor === 'string' && UUID.test(valor) ? valor : null;
}

function noDisponible(): Response {
  return new Response(null, { status: ESTADO_HTTP.noDisponible, headers: { 'cache-control': 'no-store' } });
}

function formularioDe(peticion: Request): Headers {
  const headers = new Headers();
  for (const nombre of CABECERAS_DEL_FORMULARIO) {
    const valor = peticion.headers.get(nombre);
    if (valor !== null) {
      headers.set(nombre, valor);
    }
  }
  return headers;
}

/** El Worker remite el POST una vez. Un resultado incierto puede haber registrado un intento o una sesión. */
export async function delegarEntradaPortal(
  peticion: Request,
  espacio: EspacioAccesoPublicoDurable,
  origen: string,
  epoca: string,
): Promise<Response> {
  try {
    const headers = formularioDe(peticion);
    headers.set(CABECERA_ORIGEN_PORTAL, origen);
    headers.set(CABECERA_EPOCA_PORTAL, epoca);
    const signal = AbortSignal.any([peticion.signal, AbortSignal.timeout(PLAZO_CLIENTE_MS)]);
    const destino = espacio.get(espacio.idFromName(NOMBRE_DEL_REGISTRO));
    const opciones: PeticionConFlujo = {
      method: 'POST',
      headers,
      body: peticion.body,
      signal,
      duplex: 'half',
    };
    const respuesta = await destino.fetch(new Request(ORIGEN_DEL_REGISTRO + RUTA_ENTRADA_DURABLE, opciones));
    if (respuesta.status === ESTADO_HTTP.solicitudIncorrecta) {
      await respuesta.body?.cancel();
      return noDisponible();
    }
    return respuesta;
  } catch {
    return noDisponible();
  }
}

interface AutoridadEntradaPortal {
  readonly limite: Pick<AlmacenSesionRecorridoSqlite, 'consumirIntentoRecorridoConEspejo'>;
  readonly sesiones: AlmacenSesionPortalSqlite;
  readonly mantenimiento: ProgramadorAlarmaDurable;
}

/** La época de credenciales vincula las dos fases de la instalación sin depender del contenido diario del paquete. */
export async function responderEntradaPortalDurable(
  peticion: Request,
  entorno: EntornoEntradaPortal,
  { limite, sesiones, mantenimiento }: AutoridadEntradaPortal,
): Promise<Response> {
  const epoca = epocaDeEntradaPortal(entorno);
  const origen = peticion.headers.get(CABECERA_ORIGEN_PORTAL);
  if (!epoca || peticion.headers.get(CABECERA_EPOCA_PORTAL) !== epoca || !origen) {
    return noDisponible();
  }
  let intentoRegistrado = false;
  try {
    const url = new URL(origen);
    if (url.protocol !== 'https:' || url.origin !== origen) {
      return noDisponible();
    }
    const opciones: PeticionConFlujo = {
      method: 'POST',
      headers: formularioDe(peticion),
      body: peticion.body,
      signal: peticion.signal,
      duplex: 'half',
    };
    const original = new Request(new URL(RUTA_ENTRADA_PORTAL, url), opciones);
    return await responderEntradaPortal(original, {
      clave: entorno.FARO_CLAVE_GENERAL,
      firma: entorno.FARO_SESION_PORTAL,
      claveLimite: entorno.FARO_LIMITE_PORTAL,
      consumirIntento: async (clave) => {
        const resultado = await limite.consumirIntentoRecorridoConEspejo(clave);
        intentoRegistrado = true;
        return resultado;
      },
      sesionesDisponibles: async () => sesiones.disponible(Math.floor(Date.now() / MILISEGUNDOS)),
      registrarSesion: async (huella, caduca) => {
        await registrarSesionPortal(sesiones, mantenimiento.cubrir, { huella, caduca });
      },
    });
  } catch {
    return noDisponible();
  } finally {
    if (intentoRegistrado) {
      await mantenimiento.arranque().catch(() => undefined);
    }
  }
}
