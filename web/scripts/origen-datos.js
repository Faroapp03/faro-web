// La página «Origen de los datos» (origen-datos.html): el informe de fuentes del informe laboral de la pestaña que la
// abrió con su botón «Origen de los datos». Copia ese informe, que es de la misma web, y monta sus hojas con
// scripts/origen-datos-hojas.js; no pide nada a la red ni guarda nada. Si la página no se abrió así (o esa pestaña ya no
// tiene el informe), dice cómo abrirla. «Imprimir o guardar en PDF» imprime sus hojas, con su propio título de PDF.
//
// Las hojas son A4, en pantalla y en papel, y cada una lleva lo que saldrá en su página: las piezas de cada bloque se
// reparten midiendo en una hoja de 210 mm a 96 ppp (794 px) fuera de la vista. Como toda la hoja se mide en cqi, en la
// pantalla ancha y en el papel cabe lo mismo; en el móvil la hoja crece con su letra y conserva su reparto.

import './sitio.js';
import { construirOrigen } from './origen-datos-hojas.js';

/** El aire mínimo entre lo último de una hoja y su pie, en px de la hoja de medida: el margen para el redondeo. */
const AIRE = 10;

/** @import { Bloque } from './origen-datos-hojas.js' */

/** Los grupos que no se separan: un título, o lo marcado con data-con-el-siguiente, va con lo que le sigue. @param {Element[]} piezas */
function grupos(piezas) {
  /** @type {Element[][]} */
  const lista = [];
  /** @type {Element[]} */
  let actual = [];
  for (const pieza of piezas) {
    actual.push(pieza);
    if (!/^H[1-6]$/u.test(pieza.tagName) && !pieza.hasAttribute('data-con-el-siguiente')) {
      lista.push(actual);
      actual = [];
    }
  }
  return actual.length ? [...lista, actual] : lista;
}

/** El cuerpo de una hoja. @param {HTMLElement} hoja @returns {HTMLElement} */
const cuerpoDe = (hoja) => /** @type {HTMLElement} */ (hoja.querySelector('.origen-datos-cuerpo'));

/** Si lo último de la hoja llega a su pie. @param {HTMLElement} hoja */
function seSale(hoja) {
  const ultimo = cuerpoDe(hoja).lastElementChild;
  const pie = hoja.querySelector('.origen-datos-pie');
  return Boolean(ultimo && pie && ultimo.getBoundingClientRect().bottom + AIRE > pie.getBoundingClientRect().top);
}

/**
 * Reparte los bloques en hojas A4 midiendo fuera de la vista; cada bloque empieza en hoja nueva y un grupo que no cabe
 * pasa entero a la siguiente. Numera los folios y deja las hojas en el documento.
 * @param {HTMLElement} documento @param {Bloque[]} bloques @param {(nombre: string) => HTMLElement} nuevaHoja
 */
async function repartir(documento, bloques, nuevaHoja) {
  await document.fonts.ready;
  const medida = document.createElement('div');
  medida.className = 'origen-datos-medida';
  medida.setAttribute('aria-hidden', 'true');
  documento.after(medida);
  /** @type {HTMLElement[]} */
  const hojas = [];
  const abrir = (/** @type {string} */ nombre) => {
    const hoja = nuevaHoja(nombre);
    medida.append(hoja);
    hojas.push(hoja);
    return hoja;
  };
  for (const { nombre, piezas } of bloques) {
    let hoja = abrir(nombre);
    for (const grupo of grupos(piezas)) {
      const habia = cuerpoDe(hoja).childElementCount;
      cuerpoDe(hoja).append(...grupo);
      if (habia && seSale(hoja)) {
        hoja = abrir(nombre);
        cuerpoDe(hoja).append(...grupo);
      }
    }
  }
  hojas.forEach((hoja, indice) => {
    const folio = hoja.querySelector('.origen-datos-folio');
    if (folio) {
      folio.textContent = `${indice + 1} / ${hojas.length}`;
    }
  });
  documento.replaceChildren(...hojas);
  medida.remove();
}

/** El informe laboral de la pestaña que abrió esta, copiado aquí; si no hay, null. @returns {HTMLElement | null} */
function informeQueLaAbrio() {
  try {
    const informe = window.opener?.document?.querySelector('.informe-breve');
    return informe instanceof window.opener.HTMLElement
      ? /** @type {HTMLElement} */ (document.importNode(informe, true))
      : null;
  } catch {
    return null;
  }
}

const pagina = document.querySelector('main[data-origen-datos]');
const informe = informeQueLaAbrio();
if (pagina instanceof HTMLElement && informe) {
  const { idioma, titulo, bloques, nuevaHoja } = construirOrigen(informe);
  pagina.lang = idioma;
  const documento = pagina.querySelector('[data-origen-documento]');
  if (documento instanceof HTMLElement) {
    await repartir(documento, bloques, nuevaHoja);
  }
  pagina.querySelector('[data-origen-sin-informe]')?.setAttribute('hidden', '');
  pagina.querySelector('[data-origen-acciones]')?.removeAttribute('hidden');
  /** @type {string | null} */
  let tituloDeLaPagina = null;
  window.addEventListener('beforeprint', () => {
    tituloDeLaPagina = document.title;
    document.title = titulo;
  });
  window.addEventListener('afterprint', () => {
    document.title = tituloDeLaPagina ?? document.title;
  });
  pagina.querySelector('#imprimir')?.addEventListener('click', () => window.print());
}
