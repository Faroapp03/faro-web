// «Firma de la web» en el Inicio: el panel pide a la raíz de la web su archivo de firmas y dice cuántos días quedan
// antes de que los dispositivos la rechacen, y qué hacer cuando quedan pocos. No pasa por el servidor del panel: lo
// calcula este navegador con su fecha (firma-web.js). Sin respuesta no se afirma nada: se dice «sin comprobar».
import { texto } from '../scripts/textos.js';
import { marcaEstado } from './estado-visual.js';
import { fechaAbsoluta } from './fechas-panel.js';
import { vigenciaDeRespuesta } from './firma-web.js';

/** @typedef {import('./firma-web.js').EstadoFirmaWeb} EstadoFirmaWeb */
/** @typedef {import('./firma-web.js').VigenciaFirmaWeb} VigenciaFirmaWeb */
/** @typedef {import('./estado-visual.js').TonoEstado} TonoEstado */
/** @typedef {Readonly<{tono:TonoEstado,palabra:string,frases:readonly string[]}>} PresentacionFirmaWeb */

/** El archivo de firmas, desde la raíz de la web: el panel se sirve del mismo origen. */
export const RUTA_FIRMA_WEB = '/firmas/manifiesto.firma.json';
const DESTINO = 'estado-firma-web';

/** El tono de cada estado; la palabra que lo acompaña lo dice también sin color.
 * @type {Readonly<Record<EstadoFirmaWeb,TonoEstado>>} */
export const TONO_DE_FIRMA_WEB = Object.freeze({
  'sin-firma': 'nada',
  vigente: 'bien',
  aviso: 'atencion',
  alarma: 'fallo',
  caducada: 'fallo',
  ilegible: 'fallo',
});

const t = (/** @type {string} */ clave, /** @type {Record<string,string|number>} */ valores = {}) =>
  texto(`panel.firma.${clave}`, valores);
/** @param {string} accion */
const queHacer = (accion) => texto('panel.servicio.que-hacer', { accion });

/** Los días que quedan y la fecha, y qué hacer cuando quedan pocos.
 * @param {VigenciaFirmaWeb} vigencia @param {number} dias @param {string} fecha @returns {readonly string[]} */
function frasesConPlazo(vigencia, dias, fecha) {
  const plazo = t(dias === 1 ? 'detalle.un-dia' : 'detalle.dias', { dias, fecha });
  return vigencia.estado === 'vigente' ? [plazo] : [plazo, t('consecuencia.pendiente'), queHacer(t('accion.renovar'))];
}
/** Sin días enteros: o ya ha caducado o lo hará antes de un día, y cada caso se dice con su verbo.
 * @param {string} caduca @param {number} ahora @returns {PresentacionFirmaWeb} */
function presentarSinDias(caduca, ahora) {
  const fecha = fechaAbsoluta(caduca);
  const frases =
    Date.parse(caduca) > ahora
      ? [t('detalle.ultimo-dia', { fecha }), t('consecuencia.pendiente')]
      : [t('detalle.caducada', { fecha }), t('consecuencia.caducada')];
  const palabra = t(Date.parse(caduca) > ahora ? 'estado.ultimo-dia' : 'estado.caducada');
  return { tono: TONO_DE_FIRMA_WEB.caducada, palabra, frases: [...frases, queHacer(t('accion.renovar'))] };
}

/**
 * Lo que se enseña de una lectura: el tono, su palabra y las frases. Sin lectura (null) se dice «sin comprobar».
 * @param {VigenciaFirmaWeb|null} vigencia @param {number} [ahora] En milisegundos.
 * @returns {PresentacionFirmaWeb}
 */
export function presentarFirmaWeb(vigencia, ahora = Date.now()) {
  if (vigencia === null) {
    return { tono: 'nada', palabra: texto('panel.servicio.sin-comprobar'), frases: [t('detalle.sin-comprobar')] };
  }
  const { estado, dias, caduca } = vigencia;
  const tono = TONO_DE_FIRMA_WEB[estado];
  if (dias === null || caduca === null) {
    const equipo = queHacer(texto('panel.servicio.accion.equipo'));
    const frases = estado === 'ilegible' ? [t('detalle.ilegible'), equipo] : [t('detalle.sin-firma')];
    return { tono, palabra: t(`estado.${estado}`), frases };
  }
  if (estado === 'caducada') {
    return presentarSinDias(caduca, ahora);
  }
  return { tono, palabra: t(`estado.${estado}`), frases: frasesConPlazo(vigencia, dias, fechaAbsoluta(caduca)) };
}

/** @param {HTMLElement} destino @param {PresentacionFirmaWeb} presentacion */
function pintar(destino, { tono, palabra, frases }) {
  const estado = document.createElement('p');
  estado.append(marcaEstado(tono, palabra));
  const parrafos = frases.map((frase) => {
    const parrafo = document.createElement('p');
    parrafo.textContent = frase;
    return parrafo;
  });
  destino.replaceChildren(estado, ...parrafos);
}
/** @param {HTMLElement} destino @param {VigenciaFirmaWeb|null} vigencia @param {number} [ahora] En milisegundos. */
export function mostrarFirmaWeb(destino, vigencia, ahora = Date.now()) {
  pintar(destino, presentarFirmaWeb(vigencia, ahora));
}

/**
 * Pide el archivo de firmas sin caché y lo lee con la fecha de este navegador.
 * @param {number} [ahora] En milisegundos. @param {typeof fetch} [pedir]
 * @returns {Promise<VigenciaFirmaWeb|null>} null si la petición no ha tenido respuesta: no se sabe nada.
 */
export async function consultarFirmaWeb(ahora = Date.now(), pedir = fetch) {
  try {
    const respuesta = await pedir(RUTA_FIRMA_WEB, { cache: 'no-store' });
    return vigenciaDeRespuesta({ ok: respuesta.ok, cuerpo: respuesta.ok ? await respuesta.text() : '' }, ahora);
  } catch {
    return null;
  }
}

/**
 * Lee la firma al arrancar el panel y cada vez que alguien entra, y la pinta en su sitio del Inicio. Lo mismo ya
 * pintado no se vuelve a pintar, para que el lector de pantalla no lo repita.
 * @returns {{traducir:()=>void}} `traducir` repinta la última lectura en el idioma actual.
 */
export function iniciarFirmaWeb() {
  const destino = document.getElementById(DESTINO);
  /** @type {VigenciaFirmaWeb|null} */
  let ultima = null;
  let leida = false;
  let pintado = '';
  const repintar = () => {
    const presentacion = presentarFirmaWeb(ultima);
    const firma = JSON.stringify(presentacion);
    if (destino && leida && firma !== pintado) {
      pintado = firma;
      pintar(destino, presentacion);
    }
  };
  const consultar = async () => {
    ultima = await consultarFirmaWeb();
    leida = true;
    repintar();
  };
  document.addEventListener('panel:entrar', () => void consultar());
  void consultar();
  return { traducir: repintar };
}
