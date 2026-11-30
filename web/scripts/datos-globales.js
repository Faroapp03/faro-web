// «Datos globales · Cataluña» (datos-globales.html), la primera de las tres páginas del dossier. Es corta: ocho
// preguntas, cada una como una diapositiva (datos-globales/diapositivas.js). Del 01 al 04, el trabajo
// en Cataluña; del 05 al 08, la IA en el trabajo, con la brecha de género al final. Las cifras del trabajo llegan
// resumidas en la propia página (trabajo.js, `leerResumenTrabajo`) y las de la IA, del archivo de datos globales
// (datos-globales/pagina.js). El índice pone las del trabajo a la izquierda y las de la IA a la derecha; hay un
// capítulo por página (datos-globales/paginacion.js) y su número sale de capitulos.js.
// Empieza importando sitio.js: no escribe nada antes de tener su diccionario.

import './sitio.js';
import './compatibilidad.js';
import { CAPITULOS_DEL_TRABAJO, numeroDelCapitulo } from './datos-globales/capitulos.js';
import { leerResumenCursos } from './datos-globales/cursos.js';
import { diapositivasDelDossier } from './datos-globales/diapositivas.js';
import { cargarLaPagina } from './datos-globales/pagina.js';
import { abrirPaginaDe, paginarCapitulos, seguirFragmento } from './datos-globales/paginacion.js';
import { entradasDelIndice, saltosConFoco } from './datos-globales/seccion.js';
import { leerResumenTrabajo } from './datos-globales/trabajo.js';
import { crear, porId } from './dom.js';

/**
 * @import { DatosGlobales } from './datos-globales/datos.js'
 */

const preguntas = porId('datos-globales-preguntas');
const indice = porId('datos-globales-indice', HTMLOListElement);
const resumen = porId('datos-globales-resumen');
const capitulos = porId('datos-globales-capitulos');
const barra = porId('datos-globales-paginas');
const lista = porId('datos-globales-paginas-lista');
const estadoDePagina = porId('datos-globales-pagina-estado');
/** @type {import('./datos-globales/paginacion.js').Paginacion | null} */
let paginacion = null;
const abrir = (/** @type {HTMLElement} */ destino) => {
  if (paginacion) {
    abrirPaginaDe(paginacion, destino);
  }
};

/**
 * Una mitad del índice: el trabajo en Cataluña a la izquierda y la IA en el trabajo a la derecha.
 * @param {HTMLElement[]} entradas
 */
function mitad(entradas) {
  return crear(
    'li',
    { className: 'dg-indice-mitad' },
    crear('ol', { className: 'dg-indice-mitad-lista' }, ...entradas),
  );
}

/** @param {DatosGlobales} datos */
function ensenar(datos) {
  const trabajo = leerResumenTrabajo();
  if (!trabajo) {
    throw new Error('Falta el resumen del trabajo en la página: la construcción no lo dejó');
  }
  const { secciones, ids } = diapositivasDelDossier(datos, trabajo, leerResumenCursos());
  const entradas = entradasDelIndice(secciones);
  const delTrabajo = (/** @type {number} */ i) => CAPITULOS_DEL_TRABAJO.includes(ids[i] ?? '');
  resumen.hidden = true;
  capitulos.replaceChildren(...secciones);
  indice.classList.add('dg-indice--dossier');
  indice.replaceChildren(
    mitad(entradas.filter((_, i) => delTrabajo(i))),
    mitad(entradas.filter((_, i) => !delTrabajo(i))),
  );
  paginacion = paginarCapitulos({
    capitulos: secciones,
    barra,
    lista,
    estado: estadoDePagina,
    numeros: ids.map(numeroDelCapitulo),
  });
  preguntas.hidden = false;
  capitulos.hidden = false;
}

seguirFragmento(() => paginacion, resumen);
saltosConFoco(resumen, abrir);
saltosConFoco(preguntas, abrir);
saltosConFoco(capitulos, abrir);
// Sin await: la página ya está entera y los datos se pintan al llegar; un fallo del programa sale en la consola como
// promesa rechazada, con la región de estado ya escrita (datos-globales/pagina.js).
void cargarLaPagina(ensenar);
