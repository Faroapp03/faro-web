// Vigencia de la firma de la web. Cuando la web lleva raíz de firmas, su construcción publica en la raíz el archivo
// firmas/manifiesto.firma.json con dos sobres: el certificado de la clave diaria y la declaración del manifiesto. Cada
// uno trae su fecha de caducidad y, al pasar la primera, todos los dispositivos rechazan la web. Aquí solo se calcula,
// con el archivo ya recibido y una fecha: quien lo pide y quien lo pinta es vista-firma-web.js.

/** @typedef {'sin-firma'|'vigente'|'aviso'|'alarma'|'caducada'|'ilegible'} EstadoFirmaWeb */
/** @typedef {Readonly<{estado:EstadoFirmaWeb,dias:number|null,caduca:string|null}>} VigenciaFirmaWeb */

/** Lista cerrada de estados: sin archivo, con margen, con 30 días o menos, con 7 o menos, sin días y sin lectura. */
export const ESTADOS_FIRMA_WEB = Object.freeze(
  /** @type {const} */ (['sin-firma', 'vigente', 'aviso', 'alarma', 'caducada', 'ilegible']),
);
/** Con estos días o menos se avisa: queda tiempo para renovar la clave diaria con calma. */
export const DIAS_DE_AVISO = 30;
/** Con estos días o menos es una alarma: hay que renovar ya. */
export const DIAS_DE_ALARMA = 7;

const FORMATO = 1;
const DIA_MS = 86_400_000;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/u;
const CARACTERES_POR_GRUPO = 4;
const LECTOR_UTF8 = new TextDecoder('utf-8', { fatal: true });
/** @type {VigenciaFirmaWeb} */
const SIN_FIRMA = Object.freeze({ estado: 'sin-firma', dias: null, caduca: null });
/** @type {VigenciaFirmaWeb} */
const ILEGIBLE = Object.freeze({ estado: 'ilegible', dias: null, caduca: null });

/** El JSON de un texto, o `undefined` si no lo es. @param {string} texto @returns {unknown} */
function jsonDe(texto) {
  try {
    return JSON.parse(texto);
  } catch {
    return undefined;
  }
}
/** El JSON que un sobre lleva en `contenido`, en base64 estándar; `undefined` si no se puede leer.
 * @param {unknown} sobre @returns {unknown} */
function contenidoDelSobre(sobre) {
  const codificado = /** @type {{contenido?:unknown}|null|undefined} */ (sobre)?.contenido;
  if (typeof codificado !== 'string' || !BASE64.test(codificado) || codificado.length % CARACTERES_POR_GRUPO !== 0) {
    return undefined;
  }
  try {
    return jsonDe(LECTOR_UTF8.decode(Uint8Array.from(atob(codificado), (letra) => letra.charCodeAt(0))));
  } catch {
    return undefined;
  }
}
/** La caducidad de un sobre tal como llega, o null si su contenido no es del formato conocido o no trae una fecha.
 * @param {unknown} sobre @returns {string|null} */
function caducidadDelSobre(sobre) {
  const contenido = /** @type {{formato?:unknown,caduca?:unknown}|null|undefined} */ (contenidoDelSobre(sobre));
  const caduca = contenido?.formato === FORMATO ? contenido.caduca : null;
  return typeof caduca === 'string' && Number.isFinite(Date.parse(caduca)) ? caduca : null;
}
/** @param {number} dias @returns {EstadoFirmaWeb} */
function estadoDe(dias) {
  if (dias <= 0) {
    return 'caducada';
  }
  if (dias <= DIAS_DE_ALARMA) {
    return 'alarma';
  }
  return dias <= DIAS_DE_AVISO ? 'aviso' : 'vigente';
}

/**
 * Cuándo deja de valer la web, que es la más próxima de las dos caducidades del archivo, y los días enteros que quedan
 * hasta entonces. Lo que no se puede leer se dice ilegible y sin días: no se inventa un plazo.
 * @param {unknown} documento El JSON de firmas/manifiesto.firma.json, ya interpretado.
 * @param {number} ahora En milisegundos.
 * @returns {VigenciaFirmaWeb}
 */
export function vigenciaDeFirma(documento, ahora) {
  const firmas = /** @type {{formato?:unknown,certificado?:unknown,declaracion?:unknown}|null|undefined} */ (documento);
  const delCertificado = caducidadDelSobre(firmas?.certificado);
  const deLaDeclaracion = caducidadDelSobre(firmas?.declaracion);
  if (firmas?.formato !== FORMATO || delCertificado === null || deLaDeclaracion === null || !Number.isFinite(ahora)) {
    return ILEGIBLE;
  }
  const caduca = Date.parse(deLaDeclaracion) < Date.parse(delCertificado) ? deLaDeclaracion : delCertificado;
  const dias = Math.floor((Date.parse(caduca) - ahora) / DIA_MS);
  return Object.freeze({ estado: estadoDe(dias), dias, caduca });
}

/**
 * La vigencia que se deduce de la respuesta a la petición del archivo. Una respuesta que no es 2xx dice que no hay
 * archivo, es decir, que la web no lleva firmas; un cuerpo que no es JSON es un archivo ilegible.
 * @param {Readonly<{ok:boolean,cuerpo:string}>} respuesta @param {number} ahora En milisegundos.
 * @returns {VigenciaFirmaWeb}
 */
export function vigenciaDeRespuesta({ ok, cuerpo }, ahora) {
  return ok ? vigenciaDeFirma(jsonDe(cuerpo), ahora) : SIN_FIRMA;
}
