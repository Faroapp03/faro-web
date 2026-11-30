// «Datos globales · Unión Europea» (datos-globales-ue.html), la segunda de las tres páginas del dossier, con el mismo
// diseño y las mismas preguntas que la de Cataluña (datos-globales.js): ocho diapositivas (datos-globales/
// diapositivas-ue.js), del 01 al 04 el trabajo en la UE-27 y del 05 al 08 la IA en el trabajo, con la brecha de género
// al final. Las cifras del trabajo llegan resumidas en la propia página (`leerResumenUe`) y las de la IA, del archivo
// de datos globales (datos-globales/pagina.js). El índice pone las del trabajo a la izquierda y las de la IA a la
// derecha; hay un capítulo por página (datos-globales/paginacion.js).
// Empieza importando sitio.js: no escribe nada antes de tener su diccionario.

import './sitio.js';
import './compatibilidad.js';
import { CAPITULOS_DEL_TRABAJO, numeroDelCapitulo } from './datos-globales/capitulos.js';
import { leerResumenCursos } from './datos-globales/cursos.js';
import { diapositivasDeLaUe, leerResumenUe } from './datos-globales/diapositivas-ue.js';
import { cargarLaPagina } from './datos-globales/pagina.js';
import { abrirPaginaDe, paginarCapitulos, seguirFragmento } from './datos-globales/paginacion.js';
import { entradasDelIndice, saltosConFoco } from './datos-globales/seccion.js';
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
 * Una mitad del índice: el trabajo en la UE a la izquierda y la IA en el trabajo a la derecha.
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
  const trabajo = leerResumenUe();
  if (!trabajo) {
    throw new Error('Falta el resumen del trabajo de la UE en la página: la construcción no lo dejó');
  }
  const { secciones, ids } = diapositivasDeLaUe(datos, trabajo, leerResumenCursos());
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
