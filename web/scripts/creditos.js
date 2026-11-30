// Créditos (creditos.html), por páginas dentro de cada sección. La sección se cambia solo desde el índice
// (scripts/etapas.js); dentro de la que se ve, las fichas se reparten en páginas de POR_PAGINA como mucho, todas con el
// mismo número o una más en las primeras (el reparto de la Biblioteca: nunca queda una ficha suelta). Al pie del panel
// de la sección, su propio panel de páginas, más pequeño que el de la web y solo con flechas («‹ 1 2 3 ›»), y debajo
// qué fichas se ven («Fichas 7–12 de 43»): así se lee como una paginación de la sección, no de la página. Una sección
// que cabe en una página no lo lleva.
//
// Cada grupo (un organismo, con su título y sus condiciones) se ve si alguna de sus fichas está en la página; un
// subgrupo (h4), si alguna de las suyas; la cabecera de una parte («Otros países») y lo que la sigue hasta su primer
// grupo, si alguno de los grupos que vienen detrás se ve; una nota detrás de un grupo, con ese grupo; el título y la
// entradilla de la sección, siempre. Al pasar de página la vista no salta: el panel de páginas queda en el mismo sitio
// de la pantalla, como en la Biblioteca. Una dirección con fragmento a algo de una ficha (#f-…) abre la página de esa
// ficha.
//
// Las fichas de otras páginas llevan data-otra-pagina, que la hoja oculta solo en pantalla: al imprimir salen todas.
// Sin este script se lee todo. No usa red ni almacenamiento.

import './sitio.js';
import { crear } from './dom.js';
import { escribir, escribirAtributo } from './idioma.js';
import { marcarPasos, pasoDePagina } from './pasos-de-pagina.js';
import { traducible } from './textos.js';

/** Fichas por página como mucho: las mismas que en la Biblioteca. */
const POR_PAGINA = 6;
const OTRA = 'data-otra-pagina';
const FICHA = 'li.credito';

/**
 * @typedef {{ elemento: Element, fichas: Element[] }} Dependiente
 * @typedef {{ seccion: HTMLElement, fichas: Element[], dependientes: Dependiente[], reparto: [number, number][],
 *   actual: number, lista: HTMLElement | null, numeros: HTMLButtonElement[], cuenta: HTMLElement | null }} Estado
 */

/**
 * El reparto de `total` fichas en páginas de POR_PAGINA como mucho, con el mismo número en todas o una más en las
 * primeras (14: 5, 5 y 4). Devuelve el principio y el final (sin incluir) de cada página.
 * @param {number} total @returns {[number, number][]}
 */
function repartir(total) {
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const base = Math.floor(total / paginas);
  /** @type {[number, number][]} */
  const reparto = [];
  let desde = 0;
  for (let pagina = 0; pagina < paginas; pagina += 1) {
    const hasta = desde + base + (pagina < total % paginas ? 1 : 0);
    reparto.push([desde, hasta]);
    desde = hasta;
  }
  return reparto;
}

/** @param {Element} elemento @returns {Element[]} */
const fichasDe = (elemento) => [...elemento.querySelectorAll(FICHA)];

/** Los grupos de una sección y sus subgrupos (h4), cada uno con sus fichas. @param {Element[]} grupos @returns {Dependiente[]} */
function gruposYSubgrupos(grupos) {
  return grupos.flatMap((grupo) => [
    { elemento: grupo, fichas: fichasDe(grupo) },
    ...[...grupo.querySelectorAll(':scope > h4')].map((subgrupo) => ({
      elemento: subgrupo,
      fichas: subgrupo.nextElementSibling ? fichasDe(subgrupo.nextElementSibling) : [],
    })),
  ]);
}

/**
 * Lo que va suelto entre los grupos: la cabecera de una parte y lo que la sigue hasta su primer grupo dependen de los
 * grupos que vienen detrás; una nota, del grupo de delante; lo de antes del primer grupo no depende de nada.
 * @param {HTMLElement} seccion @param {Element[]} grupos @returns {Dependiente[]}
 */
function sueltos(seccion, grupos) {
  /** @type {Dependiente[]} */
  const dependientes = [];
  /** @type {Element[] | null} */
  let deLaParte = null;
  /** @type {Element | null} */
  let grupoAnterior = null;
  for (const hijo of seccion.children) {
    if (hijo.classList.contains('credito-grupo')) {
      grupoAnterior = hijo;
      deLaParte = null;
      continue;
    }
    if (hijo.classList.contains('creditos-parte')) {
      deLaParte = grupos.filter((grupo) => hijo.compareDocumentPosition(grupo) & Node.DOCUMENT_POSITION_FOLLOWING);
    }
    const de = deLaParte ?? (grupoAnterior ? [grupoAnterior] : null);
    if (de) {
      dependientes.push({ elemento: hijo, fichas: de.flatMap(fichasDe) });
    }
  }
  return dependientes;
}

/**
 * Lo que depende de las fichas en una sección: los grupos y sus subgrupos, las cabeceras de parte y las notas.
 * @param {HTMLElement} seccion @returns {Dependiente[]}
 */
function dependientesDe(seccion) {
  const grupos = [...seccion.querySelectorAll(':scope > .credito-grupo')];
  return [...gruposYSubgrupos(grupos), ...sueltos(seccion, grupos)];
}

/** Enseña la página `pagina` de una sección y pone al día su panel. @param {Estado} estado @param {number} pagina */
function mostrar(estado, pagina) {
  const [desde, hasta] = estado.reparto[pagina] ?? [0, estado.fichas.length];
  for (const [posicion, ficha] of estado.fichas.entries()) {
    ficha.toggleAttribute(OTRA, posicion < desde || posicion >= hasta);
  }
  for (const { elemento, fichas } of estado.dependientes) {
    elemento.toggleAttribute(OTRA, !fichas.some((ficha) => !ficha.hasAttribute(OTRA)));
  }
  estado.actual = pagina;
  estado.numeros.forEach((numero, posicion) => {
    if (posicion === pagina) {
      numero.setAttribute('aria-current', 'page');
    } else {
      numero.removeAttribute('aria-current');
    }
  });
  if (estado.lista && estado.cuenta) {
    marcarPasos(estado.lista, pagina, estado.reparto.length, estado.numeros[pagina] ?? null);
    escribir(
      estado.cuenta,
      traducible('creditos.paginas.cuenta', { desde: desde + 1, hasta, total: estado.fichas.length }),
    );
  }
}

/**
 * Pasa a otra página sin que la vista salte: el panel de páginas queda en el mismo sitio de la pantalla aunque la página
 * nueva sea más corta o más larga (como en la Biblioteca), y el foco sigue en el botón pulsado.
 * @param {Estado} estado @param {number} pagina
 */
function ir(estado, pagina) {
  if (pagina < 0 || pagina >= estado.reparto.length || pagina === estado.actual) {
    return;
  }
  const panel = estado.lista?.parentElement;
  const antes = panel?.getBoundingClientRect().top;
  mostrar(estado, pagina);
  const despues = panel?.getBoundingClientRect().top;
  if (antes !== undefined && despues !== undefined && despues !== antes) {
    window.scrollBy({ top: despues - antes, behavior: 'instant' });
  }
}

/** El panel de páginas de una sección, al pie de su panel. @param {Estado} estado @returns {HTMLElement} */
function crearPanel(estado) {
  const total = estado.reparto.length;
  estado.numeros = estado.reparto.map((_, posicion) => {
    const numero = crear('button', { type: 'button', className: 'creditos-pagina', textContent: String(posicion + 1) });
    escribirAtributo(numero, 'aria-label', traducible('creditos.pagina.nombre', { numero: posicion + 1, total }));
    numero.addEventListener('click', () => ir(estado, posicion));
    return numero;
  });
  estado.lista = crear(
    'ol',
    { className: 'creditos-paginas-lista' },
    pasoDePagina('anterior', 'creditos-paso', () => ir(estado, estado.actual - 1)),
    ...estado.numeros.map((numero) => crear('li', {}, numero)),
    pasoDePagina('siguiente', 'creditos-paso', () => ir(estado, estado.actual + 1)),
  );
  estado.cuenta = crear('p', { className: 'creditos-paginas-cuenta' });
  estado.cuenta.setAttribute('role', 'status');
  const panel = crear('nav', { className: 'creditos-paginas' }, estado.lista, estado.cuenta);
  escribirAtributo(panel, 'aria-label', traducible('creditos.paginas.nombre'));
  return panel;
}

/** Prepara una sección: sus fichas, lo que depende de ellas y, si hace falta más de una página, su panel. */
function preparar(/** @type {HTMLElement} */ seccion) {
  /** @type {Estado} */
  const estado = {
    seccion,
    fichas: fichasDe(seccion),
    dependientes: dependientesDe(seccion),
    reparto: [],
    actual: 0,
    lista: null,
    numeros: [],
    cuenta: null,
  };
  estado.reparto = repartir(estado.fichas.length);
  if (estado.reparto.length > 1) {
    seccion.append(crearPanel(estado));
  }
  mostrar(estado, 0);
  return estado;
}

/** Si el fragmento de la dirección señala algo de una ficha, abre su página y la enseña. @param {Estado[]} estados */
function abrirLaDelFragmento(estados) {
  const destino = document.getElementById(decodeURIComponent(location.hash.slice(1)));
  const ficha = destino?.closest(FICHA);
  for (const estado of estados) {
    const posicion = ficha ? estado.fichas.indexOf(ficha) : -1;
    if (posicion >= 0) {
      const pagina = estado.reparto.findIndex(([desde, hasta]) => posicion >= desde && posicion < hasta);
      if (pagina !== estado.actual) {
        mostrar(estado, pagina);
        requestAnimationFrame(() => destino?.scrollIntoView({ block: 'start', behavior: 'instant' }));
      }
      return;
    }
  }
}

const estados = [...document.querySelectorAll('.creditos .etapa')]
  .filter((seccion) => seccion instanceof HTMLElement)
  .map((seccion) => preparar(/** @type {HTMLElement} */ (seccion)));
abrirLaDelFragmento(estados);
window.addEventListener('hashchange', () => abrirLaDelFragmento(estados));
