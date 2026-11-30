// El glosario de la guía «Qué es la IA», en el orden alfabético de la lengua de la página. Cada lista
// <dl data-glosario> tiene sus entradas (<div> con su <dt> y su <dd>) escritas en el orden del castellano, que es el del
// HTML; con el diccionario cargado, y después de cada cambio de idioma, se reordenan por el término que se lee, con la
// comparación de esa lengua (Intl.Collator): en catalán, «Intel·ligència» va detrás de «IA generativa» y «Biaix»
// detrás de «Al·lucinació». Solo cambia el orden de los nodos, no su contenido, sus id ni sus enlaces. Sin la lista en
// la página, no hace nada. Sin JavaScript, el glosario se lee en el orden del HTML. No usa red ni almacenamiento.
//
// Un término subrayado en el texto de la guía (un enlace a #termino-…) no lleva al glosario: abre su tarjeta en una
// ficha sobre la página, con una (x) arriba a la derecha; al cerrarla (la x, Esc o un clic fuera) se sigue leyendo
// donde se estaba. La ficha lleva solo el término, la definición y el ejemplo si lo hay: sin «Lo explicamos en» ni
// otros enlaces. Sin JavaScript, o con Ctrl o Cmd (para abrirlo aparte), el enlace lleva al glosario como siempre.

import './sitio.js';
import { crear, pulsaFuera } from './dom.js';
import { alCambiarIdioma, escribirAtributo } from './idioma.js';
import { idiomaActual, traducible } from './textos.js';

const SVG = 'http://www.w3.org/2000/svg';
/** El id del término dentro de la ficha, que le da nombre. */
const TITULO_FICHA = 'glosario-ficha-termino';

/**
 * El término de una entrada, tal como se lee ahora: el texto de su <dt>, sin espacios de sobra.
 * @param {Element} entrada @returns {string}
 */
function terminoDe(entrada) {
  return (entrada.querySelector('dt')?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Las entradas de una lista en el orden alfabético de `idioma`, sin distinguir mayúsculas ni acentos en la primera
 * pasada (el orden de un diccionario).
 * @param {readonly Element[]} entradas @param {string} idioma @returns {Element[]}
 */
export function enOrdenAlfabetico(entradas, idioma) {
  const comparar = new Intl.Collator(idioma, { sensitivity: 'base', ignorePunctuation: false }).compare;
  return [...entradas].sort((una, otra) => comparar(terminoDe(una), terminoDe(otra)));
}

/** Ordena cada lista del glosario de la página en la lengua en curso. Si ya lo está, no toca el DOM. */
export function ordenarGlosario() {
  for (const lista of document.querySelectorAll('[data-glosario]')) {
    const entradas = [...lista.children];
    const ordenadas = enOrdenAlfabetico(entradas, idiomaActual());
    if (ordenadas.some((entrada, posicion) => entrada !== entradas[posicion])) {
      lista.replaceChildren(...ordenadas);
    }
  }
}

ordenarGlosario();
alCambiarIdioma(ordenarGlosario);

/** La (x) de la ficha, de trazo. @returns {SVGSVGElement} */
function aspa() {
  const dibujo = document.createElementNS(SVG, 'svg');
  dibujo.setAttribute('viewBox', '0 0 24 24');
  dibujo.setAttribute('aria-hidden', 'true');
  const trazo = document.createElementNS(SVG, 'path');
  trazo.setAttribute('d', 'M6 6l12 12M18 6 6 18');
  dibujo.append(trazo);
  return dibujo;
}

/**
 * La ficha, que se crea la primera vez: un diálogo con la (x) y una lista de glosario de una sola entrada.
 * @param {HTMLElement} donde Dentro de la guía, para que la entrada tome los estilos del glosario.
 * @returns {{ ficha: HTMLDialogElement, lista: HTMLElement }}
 */
function crearFicha(donde) {
  const cerrar = crear('button', { type: 'button', className: 'glosario-ficha-cerrar' }, aspa());
  escribirAtributo(cerrar, 'aria-label', traducible('comun.cerrar'));
  const lista = crear('dl', { className: 'glosario' });
  const ficha = crear('dialog', { className: 'glosario-ficha' }, cerrar, lista);
  ficha.setAttribute('aria-labelledby', TITULO_FICHA);
  cerrar.addEventListener('click', () => ficha.close());
  ficha.addEventListener('click', (evento) => {
    if (pulsaFuera(ficha, evento)) {
      ficha.close();
    }
  });
  donde.append(ficha);
  return { ficha, lista };
}

/** Los términos del texto abren su ficha en lugar de llevar al glosario. */
function prepararFichas() {
  const guia = document.querySelector('.guia-ia');
  if (!(guia instanceof HTMLElement) || typeof HTMLDialogElement !== 'function') {
    return;
  }
  /** @type {{ ficha: HTMLDialogElement, lista: HTMLElement } | null} */
  let partes = null;
  guia.addEventListener('click', (evento) => {
    const enlace = evento.target instanceof Element ? evento.target.closest('a[href^="#termino-"]') : null;
    const aparte = evento.button !== 0 || evento.metaKey || evento.ctrlKey || evento.shiftKey || evento.altKey;
    if (!enlace || aparte || enlace.closest('[data-glosario], .glosario-ficha')) {
      return;
    }
    const entrada = document.getElementById(decodeURIComponent(enlace.getAttribute('href')?.slice(1) ?? ''));
    if (!entrada?.matches('.glosario-entrada')) {
      return;
    }
    evento.preventDefault();
    partes ??= crearFicha(guia);
    const copia = /** @type {HTMLElement} */ (entrada.cloneNode(true));
    copia.removeAttribute('id');
    copia.querySelector('dt')?.setAttribute('id', TITULO_FICHA);
    partes.lista.replaceChildren(copia);
    partes.ficha.showModal();
  });
}

prepararFichas();
