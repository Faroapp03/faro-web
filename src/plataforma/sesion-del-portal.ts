/** Creación y comprobación comunes del token de sesión, tanto local como en la autoridad. */
import { aBase64Url, deBase64Url } from '../comun/base64url.js';

export const COOKIE = '__Host-faro-portal';
const SEGUNDOS = 3600;
const MILISEGUNDOS = 1000;
const BASE_HEXADECIMAL = 16;
const BYTES_ALEATORIOS = 16;
const TRES_PARTES = 3;
const HMAC = { name: 'HMAC', hash: 'SHA-256' } as const;
const encoder = new TextEncoder();

const MIN_SECRETO = 32;

export function firmaPortalValida(valor: unknown): valor is string {
  return typeof valor === 'string' && encoder.encode(valor).length >= MIN_SECRETO;
}

async function hmac(secreto: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secreto), HMAC, false, ['sign', 'verify']);
}
function mensaje(caduca: string, nonce: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(`faro/sesion-portal/v2.${caduca}.${nonce}`);
}
async function huellaDeNonce(nonce: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(`faro/sesion-portal/huella/v1.${nonce}`));
  return Array.from(new Uint8Array(hash), (b) => b.toString(BASE_HEXADECIMAL).padStart(2, '0')).join('');
}
export async function cookieNueva(
  firma: string,
  ahora: number,
): Promise<{ cookie: string; huella: string; caduca: number }> {
  const caduca = String(Math.floor(ahora / MILISEGUNDOS) + SEGUNDOS);
  const nonce = aBase64Url(crypto.getRandomValues(new Uint8Array(BYTES_ALEATORIOS)));
  const mac = aBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', await hmac(firma), mensaje(caduca, nonce))));
  return {
    cookie: `${COOKIE}=${caduca}.${nonce}.${mac}; Path=/; Max-Age=${SEGUNDOS}; Secure; HttpOnly; SameSite=Strict`,
    huella: await huellaDeNonce(nonce),
    caduca: Number(caduca),
  };
}
/** Conserva solo el token de portal y rechaza duplicados, sin preparar otras cookies. */
export function tokenSesionPortal(headers: Headers): string | null {
  const cookies = headers.get('cookie');
  if (cookies === null) {
    return null;
  }
  let token: string | null = null;
  for (const valor of cookies.split(';')) {
    const cookie = valor.trim();
    if (cookie.startsWith(`${COOKIE}=`)) {
      if (token !== null) {
        return null;
      }
      token = cookie.slice(COOKIE.length + 1);
    }
  }
  return token;
}

export async function verificarTokenSesionPortal(
  token: string,
  firma: string,
  ahora: number,
): Promise<{ huella: string } | null> {
  const partes = token.split('.');
  if (
    partes?.length !== TRES_PARTES ||
    !/^\d+$/.test(partes[0] ?? '') ||
    !/^[A-Za-z0-9_-]{22}$/.test(partes[1] ?? '') ||
    !/^[A-Za-z0-9_-]{43}$/.test(partes[2] ?? '')
  ) {
    return null;
  }
  const [caduca = '', nonce = '', macTexto = ''] = partes;
  const tiempo = Number(caduca);
  const presente = Math.floor(ahora / MILISEGUNDOS);
  if (!Number.isSafeInteger(tiempo) || tiempo <= presente || tiempo > presente + SEGUNDOS) {
    return null;
  }
  const mac = deBase64Url(macTexto);
  const aleatorio = deBase64Url(nonce);
  if (
    !mac ||
    !aleatorio ||
    aBase64Url(mac) !== macTexto ||
    aBase64Url(aleatorio) !== nonce ||
    !(await crypto.subtle.verify('HMAC', await hmac(firma), mac, mensaje(caduca, nonce)))
  ) {
    return null;
  }
  return { huella: await huellaDeNonce(nonce) };
}
