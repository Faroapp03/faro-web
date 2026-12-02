/** Validación y emisión de la sesión del portal sobre cualquier autoridad de cuota y sesiones. */
import { ESTADO_HTTP } from '../comun/estados-http.ts';
import {
  type DecisionDelLimite,
  type IdentificadoresLimite,
  VENTANA_MS,
} from './acceso-publico/limite-continuo-sqlite.ts';
import { CABECERA_LIMITE, DEL_PORTAL_PRIVADO, LIMITE_SATURADO } from './cabeceras-portal.ts';
import { identificadoresLimitePortal } from './limite-portal.ts';
import { cookieNueva, firmaPortalValida } from './sesion-del-portal.ts';

export interface OpcionesEntradaPortal {
  readonly clave: unknown;
  readonly firma: unknown;
  readonly claveLimite: unknown;
  readonly registrarSesion: (huella: string, caduca: number) => Promise<void>;
  /** Si el almacén puede guardar ahora una sesión más; se pregunta antes de mirar las credenciales. */
  readonly sesionesDisponibles: () => Promise<boolean>;
  readonly consumirIntento: (huella: IdentificadoresLimite) => Promise<DecisionDelLimite>;
  readonly ahora?: () => number;
}

export const RUTA_ENTRADA_PORTAL = '/acceso-web/entrar';
const MILISEGUNDOS = 1000;
const MIN_SECRETO = 32;
const MAX_CLAVE = 256;
const MAX_CUERPO = 2048;
const encoder = new TextEncoder();
/**
 * Espera que anuncia el 429. El limitador cuenta los intentos en una ventana deslizante y no registra los que rechaza:
 * en el peor caso, el intento más antiguo deja de contar al cumplirse la ventana entera. La ventana es, por tanto, una
 * cota superior de la espera. El resto real exigiría que la autoridad durable devolviera la caducidad del
 * intento más antiguo, no solo si se permite el siguiente. Es la misma espera que dice el aviso de la pantalla.
 */
const ESPERA_TRAS_LIMITE_S = String(VENTANA_MS / MILISEGUNDOS);

export function noDisponible(): Response {
  return new Response(null, { status: ESTADO_HTTP.noDisponible, headers: { 'cache-control': 'no-store' } });
}
/** Un rechazo del portal (403, 405 o 429), con x-faro-portal: privado (DEL_PORTAL_PRIVADO). */
export function sinAcceso(estado: number): Response {
  return new Response(null, {
    status: estado,
    headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...DEL_PORTAL_PRIVADO },
  });
}
export function clavesValidas(
  opciones: OpcionesEntradaPortal,
): opciones is OpcionesEntradaPortal & { clave: string; firma: string; claveLimite: string } {
  const { clave, firma, claveLimite } = opciones;
  return (
    typeof clave === 'string' &&
    clave.length > 0 &&
    clave.length <= MAX_CLAVE &&
    firmaPortalValida(firma) &&
    typeof claveLimite === 'string' &&
    encoder.encode(claveLimite).length >= MIN_SECRETO &&
    firma !== clave &&
    claveLimite !== clave &&
    claveLimite !== firma
  );
}
async function leerFormulario(peticion: Request): Promise<{ usuario: string; clave: string } | null> {
  if (
    !peticion.body ||
    peticion.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/x-www-form-urlencoded'
  ) {
    return null;
  }
  const bytes = await leerCuerpo(peticion.body);
  if (!bytes) {
    return null;
  }
  let texto: string;
  try {
    texto = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  const datos = new URLSearchParams(texto);
  const usuario = datos.getAll('usuario');
  const clave = datos.getAll('clave');
  if (
    usuario.length !== 1 ||
    clave.length !== 1 ||
    [...datos.keys()].length !== 2 ||
    !usuario[0] ||
    clave[0] === undefined ||
    clave[0].length > MAX_CLAVE
  ) {
    return null;
  }
  return { usuario: usuario[0], clave: clave[0] };
}
async function leerCuerpo(cuerpo: ReadableStream<Uint8Array>): Promise<Uint8Array | null> {
  const lector = cuerpo.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const parte = await lector.read();
      if (parte.done) {
        break;
      }
      total += parte.value.byteLength;
      if (total > MAX_CUERPO) {
        return null;
      }
      partes.push(parte.value);
    }
  } finally {
    try {
      await lector.cancel();
    } finally {
      lector.releaseLock();
    }
  }
  const bytes = new Uint8Array(total);
  let posicion = 0;
  for (const parte of partes) {
    bytes.set(parte, posicion);
    posicion += parte.byteLength;
  }
  return bytes;
}
async function credencialesCorrectas(usuario: string, clave: string, esperada: string): Promise<boolean> {
  const entradas = [usuario, 'Faro', clave, esperada].map((valor) =>
    crypto.subtle.digest('SHA-256', encoder.encode(valor)),
  );
  const [u, eu, p, ep] = await Promise.all(entradas);
  if (!u || !eu || !p || !ep) {
    return false;
  }
  const pares = [
    [new Uint8Array(u), new Uint8Array(eu)],
    [new Uint8Array(p), new Uint8Array(ep)],
  ] as const;
  let diferencia = 0;
  for (const [a, b] of pares) {
    for (const [i, byte] of a.entries()) {
      const otro = b[i];
      if (otro === undefined) {
        return false;
      }
      diferencia |= byte ^ otro;
    }
  }
  return diferencia === 0;
}
export function origenSeguro(peticion: Request): boolean {
  const url = new URL(peticion.url);
  const sitio = peticion.headers.get('sec-fetch-site');
  return peticion.headers.get('origin') === url.origin && (sitio === null || sitio === 'same-origin');
}
async function autenticar(
  peticion: Request,
  opciones: OpcionesEntradaPortal & { clave: string; firma: string; claveLimite: string },
  ahora: number,
): Promise<Response> {
  if (!origenSeguro(peticion)) {
    return sinAcceso(ESTADO_HTTP.prohibido);
  }
  let permitido: DecisionDelLimite;
  try {
    permitido = await opciones.consumirIntento(
      await identificadoresLimitePortal(peticion, opciones.claveLimite, ahora),
    );
  } catch {
    return noDisponible();
  }
  if (permitido !== true) {
    const limitada = sinAcceso(ESTADO_HTTP.demasiadasPeticiones);
    limitada.headers.set('retry-after', ESPERA_TRAS_LIMITE_S);
    if (permitido === 'saturado') {
      limitada.headers.set(CABECERA_LIMITE, LIMITE_SATURADO);
    }
    return limitada;
  }
  // Antes de mirar las credenciales: si no se puede guardar la sesión, la respuesta es 503 sea cual sea la contraseña.
  // Si solo fallara al guardar, una caída parcial respondería 503 a la correcta y 403 a las demás, y diría cuál es.
  if (!(await sesionesDisponibles(opciones))) {
    return noDisponible();
  }
  const datos = await leerFormulario(peticion);
  // Sin desafío HTTP para un formulario no cabe un 401; el guion de la pantalla trata cualquier rechazo como error.
  if (!datos || !(await credencialesCorrectas(datos.usuario, datos.clave, opciones.clave))) {
    return sinAcceso(ESTADO_HTTP.prohibido);
  }
  const sesion = await cookieNueva(opciones.firma, ahora);
  // El registro vuelve a comprobar la capacidad si otra petición la consumió mientras se verificaban las credenciales.
  try {
    await opciones.registrarSesion(sesion.huella, sesion.caduca);
  } catch {
    return noDisponible();
  }
  return Response.json({ ok: true }, { headers: { 'cache-control': 'no-store', 'set-cookie': sesion.cookie } });
}
/** Si el almacén de sesiones responde y le cabe una más; un fallo cuenta como no disponible. */
async function sesionesDisponibles(opciones: OpcionesEntradaPortal): Promise<boolean> {
  try {
    return await opciones.sesionesDisponibles();
  } catch {
    return false;
  }
}
/** Entrada reutilizada por el Worker y por la autoridad durable, con los mismos controles y la misma respuesta. */
export async function responderEntradaPortal(peticion: Request, opciones: OpcionesEntradaPortal): Promise<Response> {
  const url = new URL(peticion.url);
  if (url.protocol !== 'https:' || url.pathname !== RUTA_ENTRADA_PORTAL) {
    return sinAcceso(ESTADO_HTTP.prohibido);
  }
  if (!clavesValidas(opciones)) {
    return noDisponible();
  }
  const ahora = opciones.ahora?.() ?? Date.now();
  if (!Number.isSafeInteger(ahora) || ahora < 0) {
    return noDisponible();
  }
  return peticion.method === 'POST' ? autenticar(peticion, opciones, ahora) : sinAcceso(ESTADO_HTTP.metodoNoAdmitido);
}
