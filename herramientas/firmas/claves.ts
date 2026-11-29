// Las claves de las firmas de Faro fuera del dispositivo: crearlas, leerlas y firmar con ellas. El dispositivo solo
// comprueba (web/scripts/firmas/); aquí está la otra mitad, la que usan el generador de claves (generar-claves.ts) y la
// firma del manifiesto al construir (firmar-manifiesto.ts). No define ningún formato: los algoritmos, las combinaciones,
// el id de una clave, el sobre y el mensaje firmado son los de web/scripts/firmas/firmas.js, y una clave privada se
// escribe como la que ya lee el servidor MCP (src/api/mcp/firma-de-respuesta.ts): { algoritmo, publica, privada }, con
// la pública cruda y la privada en PKCS #8, las dos en base64.
// Crea y firma OpenSSL, el de Node, que trae los tres algoritmos (Web Crypto no tiene SLH-DSA). Cada par se contrasta
// al crearlo y al leerlo con noble, el verificador del dispositivo: una privada que no corresponde a su pública, o una
// pública mal extraída, no llega a escribirse ni a firmar nada.

import { createPrivateKey, generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import {
  ALGORITMOS,
  aBase64,
  idDeLaClave,
  mensajeAFirmar,
  verificarConNoble,
} from '../../web/scripts/firmas/firmas.js';
import { bytesDeBase64 } from '../../web/scripts/firmas/sobre-dsse.js';
import { camposDe } from '../../web/scripts/json.js';

/** Una clave pública como la lee el dispositivo (clavesPublicas, en firmas.js): su id es la SHA-256 de sus bytes. */
export interface ClavePublica {
  readonly algoritmo: string;
  readonly id: string;
  readonly publica: string;
}

/** Una clave con su privada, como la de FARO_FIRMA_MCP_CLAVES: la pública cruda y la privada en PKCS #8, en base64. */
export interface ClavePrivada {
  readonly algoritmo: string;
  readonly publica: string;
  readonly privada: string;
}

/** Un sobre firmado (firmas.js): el tipo, el contenido en base64 y una firma por clave. */
export interface Sobre {
  readonly tipo: string;
  readonly contenido: string;
  readonly firmas: readonly { readonly algoritmo: string; readonly clave: string; readonly firma: string }[];
}

/** Unas claves que no sirven. El mensaje nunca lleva material de la privada. */
export class ClavesInvalidas extends Error {
  override name = 'ClavesInvalidas';
}

/** Lo que se firma para comprobar que una privada corresponde a su pública. */
const SONDA = new TextEncoder().encode('faro/firmas/sonda');

/** El par nuevo de un algoritmo admitido. Cada algoritmo se pide con su literal: así los declara Node. */
function parNuevo(algoritmo: string): { publicKey: KeyObject; privateKey: KeyObject } {
  switch (algoritmo) {
    case 'ed25519':
      return generateKeyPairSync('ed25519');
    case 'ml-dsa-65':
      return generateKeyPairSync('ml-dsa-65');
    case 'slh-dsa-shake-192s':
      return generateKeyPairSync('slh-dsa-shake-192s');
    default:
      throw new ClavesInvalidas(`El algoritmo ${algoritmo} no es de ninguna combinación de Faro`);
  }
}

/** Los bytes que debe tener la clave pública de un algoritmo admitido. */
function bytesDeLaPublica(algoritmo: string): number {
  const admitido = Object.hasOwn(ALGORITMOS, algoritmo) ? ALGORITMOS[algoritmo] : undefined;
  if (!admitido) {
    throw new ClavesInvalidas(`El algoritmo ${algoritmo} no es de ninguna combinación de Faro`);
  }
  return admitido.bytesDeLaClave;
}

/** La privada de una clave, importada; si no es PKCS #8 de su algoritmo, ClavesInvalidas. */
function privadaDe({ algoritmo, privada }: ClavePrivada): KeyObject {
  const bytes = bytesDeBase64(privada);
  if (!bytes) {
    throw new ClavesInvalidas(`La privada ${algoritmo} no está en base64`);
  }
  let importada: KeyObject;
  try {
    importada = createPrivateKey({ key: Buffer.from(bytes), format: 'der', type: 'pkcs8' });
  } catch {
    throw new ClavesInvalidas(`La privada ${algoritmo} no es una clave PKCS #8`);
  }
  if (importada.asymmetricKeyType !== algoritmo) {
    throw new ClavesInvalidas(`La privada ${algoritmo} es de otro algoritmo`);
  }
  return importada;
}

/**
 * Comprueba que la privada firma lo que su pública acepta, con noble: la firma la hace OpenSSL y la comprueba la
 * biblioteca del dispositivo.
 *
 * @param clave - La clave con su privada.
 * @throws {ClavesInvalidas} Si la pública no tiene su tamaño o la privada no le corresponde.
 */
export function comprobarClave(clave: ClavePrivada): void {
  const publica = bytesDeBase64(clave.publica);
  if (publica?.length !== bytesDeLaPublica(clave.algoritmo)) {
    throw new ClavesInvalidas(`La pública ${clave.algoritmo} no está en base64 o no tiene su tamaño`);
  }
  const firma = new Uint8Array(sign(null, SONDA, privadaDe(clave)));
  if (!verificarConNoble(clave.algoritmo, firma, SONDA, publica)) {
    throw new ClavesInvalidas(`La privada ${clave.algoritmo} no corresponde a su pública`);
  }
}

/**
 * Un juego de claves nuevo, una por algoritmo de la combinación, ya contrastado (comprobarClave).
 *
 * @param combinacion - Los algoritmos, en su orden (COMBINACIONES, en firmas.js).
 * @returns Las claves con su privada; quien las recibe decide dónde se guardan.
 */
export function generarClaves(combinacion: readonly string[]): ClavePrivada[] {
  return combinacion.map((algoritmo) => {
    const bytes = bytesDeLaPublica(algoritmo);
    const { publicKey, privateKey } = parNuevo(algoritmo);
    // La pública cruda son los últimos bytes de su SubjectPublicKeyInfo; comprobarClave rechaza una mal extraída.
    const spki = publicKey.export({ format: 'der', type: 'spki' });
    const clave = {
      algoritmo,
      publica: aBase64(new Uint8Array(spki.subarray(spki.length - bytes))),
      privada: aBase64(new Uint8Array(privateKey.export({ format: 'der', type: 'pkcs8' }))),
    };
    comprobarClave(clave);
    return clave;
  });
}

/**
 * Las públicas de unas claves, con su id, como las lee el dispositivo.
 *
 * @param claves - Las claves; solo se usa su parte pública.
 * @returns { algoritmo, id, publica } de cada una.
 */
export function publicasDe(
  claves: readonly { readonly algoritmo: string; readonly publica: string }[],
): ClavePublica[] {
  return claves.map(({ algoritmo, publica }) => {
    const bytes = bytesDeBase64(publica);
    if (!bytes) {
      throw new ClavesInvalidas(`La pública ${algoritmo} no está en base64`);
    }
    return { algoritmo, id: idDeLaClave(bytes), publica };
  });
}

/**
 * Las claves con privada de un valor leído de JSON: exactamente una por algoritmo de la combinación, cada privada
 * contrastada con su pública.
 *
 * @param valor - La lista leída, aún sin comprobar.
 * @param combinacion - Los algoritmos que debe traer, y solo esos.
 * @param que - Qué claves son, para los mensajes.
 * @returns Las claves, en el orden de la combinación.
 * @throws {ClavesInvalidas} Si falta o sobra una clave, o una no sirve.
 */
export function leerClaves(valor: unknown, combinacion: readonly string[], que: string): ClavePrivada[] {
  const lista: readonly unknown[] = Array.isArray(valor) ? valor : [];
  const algoritmos = lista.map((clave) => camposDe(clave).algoritmo);
  if (lista.length !== combinacion.length || !combinacion.every((algoritmo) => algoritmos.includes(algoritmo))) {
    throw new ClavesInvalidas(`${que} necesita las claves ${combinacion.join(' y ')}, y solo esas`);
  }
  return combinacion.map((algoritmo) => {
    const { publica, privada } = camposDe(lista.find((clave) => camposDe(clave).algoritmo === algoritmo));
    if (typeof publica !== 'string' || typeof privada !== 'string') {
      throw new ClavesInvalidas(`${que}: a la clave ${algoritmo} le falta la pública o la privada`);
    }
    const clave = { algoritmo, publica, privada };
    comprobarClave(clave);
    return clave;
  });
}

/**
 * Firma un contenido con cada clave: el sobre que comprueban comprobarSobre y comprobarSobreNativo en el dispositivo.
 *
 * @param tipo - El tipo del contenido (TIPOS), que va dentro de lo firmado.
 * @param contenido - Los bytes que se firman.
 * @param claves - Las claves de la combinación, con su privada.
 * @returns El sobre, con una firma por clave y el id de cada una.
 */
export function firmar(tipo: string, contenido: Uint8Array, claves: readonly ClavePrivada[]): Sobre {
  const mensaje = mensajeAFirmar(tipo, contenido);
  const [...ids] = publicasDe(claves);
  return {
    tipo,
    contenido: aBase64(contenido),
    firmas: claves.map((clave, indice) => ({
      algoritmo: clave.algoritmo,
      clave: ids[indice]?.id ?? '',
      firma: aBase64(new Uint8Array(sign(null, mensaje, privadaDe(clave)))),
    })),
  };
}

/** Los bytes de un contenido que se firma: su JSON, en UTF-8. El dispositivo lee los bytes firmados tal como llegan. */
export function contenidoFirmado(valor: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(valor));
}

/** Una fecha como va en lo firmado: ISO 8601 en UTC, al segundo. */
export function fechaFirmada(fecha: Date): string {
  return fecha.toISOString().replace(/\.\d{3}Z$/u, 'Z');
}
