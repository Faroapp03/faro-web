// Los bloques del «Informe del origen de los datos» (origen-datos.html), montados con un informe laboral ya pintado (o su
// copia) y los textos fijos de scripts/origen-datos-textos.js. Cada bloque es una lista de piezas sueltas (títulos,
// apartados, párrafos) que scripts/origen-datos.js reparte en hojas A4 con hojaVacia(). Para que lo entienda quien ha
// hecho su informe:
//
// - «Datos y fuentes»: un segmento por hoja del informe laboral («Datos y fuentes de “Tu trabajo y la IA”» y
//   «… de “Tu mercado laboral”»). En él, cada tarjeta y cada bloque, en el orden del informe y numerados seguidos, como
//   un apartado a todo el ancho: su tipo de dato, lo que enseña en tu informe y tres párrafos breves (de dónde sale,
//   qué hace Faro y cómo leerlo).
// - «Cómo calcula Faro»: el método en apartados breves, qué significa cada sello y el uso de la IA en Faro,
//   con el aviso «Ten en cuenta».
// - «Notas de método», si el informe las trae: las tablas de consulta del motor que son texto o tablas (el
//   detalle de las tareas, la base de la encuesta empresarial y el contexto censal), abiertas.
//
// No pide nada a la red ni guarda nada.

import { crear } from './dom.js';
import { TEXTOS_DEL_ORIGEN } from './origen-datos-textos.js';

/** Los rótulos del documento, en la lengua del informe (la de su <main lang>, que puede no ser la de la web). */
const ROTULOS = Object.freeze({
  es: {
    titulo: 'Origen de los datos',
    banda: 'Informe del origen de los datos',
    entradilla:
      'Este documento explica, apartado por apartado, de dónde sale cada dato de tu informe laboral, qué hace Faro con él y cómo leerlo. Los números siguen el orden del informe.',
    seccion: 'Datos y fuentes de «{0}»',
    enTuInforme: 'En tu informe.',
    sale: 'De dónde sale.',
    hace: 'Qué hace Faro.',
    leer: 'Cómo leerlo.',
    metodo: 'Cómo calcula Faro',
    sellos: 'Qué significa cada sello',
    ia: 'Uso de la IA en Faro',
    notas: 'Notas de método',
    notasEntradilla: 'Los datos completos que resumen algunas tarjetas, para consultarlos con calma.',
    aviso: 'Ten en cuenta.',
    avisoTexto:
      'Las cifras son de grupos de personas y no sirven para predecir tu caso ni para evaluarte. La IA puede equivocarse.',
    datos: 'Datos y fuentes',
    pie: 'Faro · Origen de los datos',
  },
  ca: {
    titulo: 'Origen de les dades',
    banda: 'Informe de l’origen de les dades',
    entradilla:
      'Aquest document explica, apartat per apartat, d’on surt cada dada del teu informe laboral, què en fa Faro i com llegir-la. Els números segueixen l’ordre de l’informe.',
    seccion: 'Dades i fonts de «{0}»',
    enTuInforme: 'Al teu informe.',
    sale: 'D’on surt.',
    hace: 'Què fa Faro.',
    leer: 'Com llegir-ho.',
    metodo: 'Com calcula Faro',
    sellos: 'Què vol dir cada segell',
    ia: 'Ús de la IA a Faro',
    notas: 'Notes de mètode',
    notasEntradilla: 'Les dades completes que resumeixen algunes targetes, per consultar-les amb calma.',
    aviso: 'Tingues en compte.',
    avisoTexto:
      'Les xifres són de grups de persones i no serveixen per predir el teu cas ni per avaluar-te. La IA es pot equivocar.',
    datos: 'Dades i fonts',
    pie: 'Faro · Origen de les dades',
  },
});
/** La frase que lee una cifra, como mucho; si es más larga, se corta en la última pausa antes. */
const LARGO_DEL_DATO = 220;

/**
 * @typedef {'es' | 'ca'} Idioma
 * @typedef {typeof ROTULOS.es} Rotulos
 * @typedef {{ titulo_es: string, titulo_ca: string, titulo_alternativo_es?: string, titulo_alternativo_ca?: string,
 *   tipo_es: string, tipo_ca: string, sale_es: string, sale_ca: string, hace_es: string, hace_ca: string,
 *   leer_es: string, leer_ca: string }} Ficha
 * @typedef {{ elemento: Element, titulo: string, ficha: Ficha | null, fuente: Element | null }} Pieza
 */

/** @param {string | null | undefined} texto @returns {string} */
const limpio = (texto) => (texto ?? '').replace(/\s+/g, ' ').trim();
/** @param {string | null | undefined} texto @returns {string} */
const normal = (texto) => limpio(texto).toLowerCase();

/**
 * El texto de un elemento con un espacio entre sus trozos (dos elementos seguidos no se pegan: «Estable 7.119»), sin
 * espacio delante de un signo de puntuación.
 * @param {Element} elemento @returns {string}
 */
function texto(elemento) {
  const trozos = [];
  const recorrido = elemento.ownerDocument.createTreeWalker(elemento, NodeFilter.SHOW_TEXT);
  for (let nodo = recorrido.nextNode(); nodo; nodo = recorrido.nextNode()) {
    trozos.push(nodo.textContent ?? '');
  }
  return limpio(trozos.join(' '))
    .replace(/\s+([.,;:)»])/g, '$1')
    .replace(/([(«])\s+/g, '$1');
}

/** Corta una frase larga en la última pausa antes de LARGO_DEL_DATO. @param {string} frase @returns {string} */
function acortar(frase) {
  if (frase.length <= LARGO_DEL_DATO) {
    return frase;
  }
  const corte = frase.slice(0, LARGO_DEL_DATO);
  const pausa = Math.max(corte.lastIndexOf('. '), corte.lastIndexOf('; '));
  return pausa > LARGO_DEL_DATO / 2 ? corte.slice(0, pausa + 1) : `${corte.slice(0, corte.lastIndexOf(' '))}…`;
}

/**
 * La frase que lee la cifra de una tarjeta: su lectura, si la tiene; si no, su cifra y sus párrafos (sin títulos,
 * leyendas ni la fuente).
 * @param {Element} tarjeta @returns {string}
 */
function datoDe(tarjeta) {
  const lectura = tarjeta.querySelector('.ib-carta-lectura');
  const partes = lectura
    ? [lectura]
    : [...tarjeta.querySelectorAll(':scope > .ib-cifra, :scope > p:not(.ib-leyenda-tareas)')];
  const frases = partes.map((parte) => {
    const copia = /** @type {Element} */ (parte.cloneNode(true));
    for (const sobra of copia.querySelectorAll('small, svg, [aria-hidden="true"]')) {
      sobra.remove();
    }
    return texto(copia);
  });
  return acortar(frases.filter(Boolean).join(' '));
}

/** La ficha de textos de una tarjeta o un bloque por su título, en cualquiera de las dos lenguas. @param {string} titulo */
function fichaDe(titulo) {
  const buscado = normal(titulo);
  /** @type {Ficha[]} */
  const fichas = TEXTOS_DEL_ORIGEN.piezas;
  return (
    fichas.find((f) => [f.titulo_es, f.titulo_ca].some((t) => normal(t) === buscado)) ??
    fichas.find((f) =>
      [f.titulo_alternativo_es, f.titulo_alternativo_ca, f.titulo_es, f.titulo_ca]
        .filter(Boolean)
        .some((t) => buscado.startsWith(normal(t).replace(/…$/u, '').split(' ').slice(0, 2).join(' '))),
    ) ??
    null
  );
}

/**
 * Los bloques sin «Fuente» de una hoja que tienen ficha (las piezas que no son tarjetas en ninguna hoja del informe): se
 * buscan por su etiqueta o por el texto de su título, con palabras enteras («Ocupació» no es «Ocupación»).
 * @param {Element} hoja @param {Set<Ficha | null>} deTarjetas Las fichas de las tarjetas de todo el informe.
 * @returns {Pieza[]}
 */
function bloquesDe(hoja, deTarjetas) {
  const todos = [...hoja.querySelectorAll('*')];
  return TEXTOS_DEL_ORIGEN.piezas
    .filter((/** @type {Ficha} */ ficha) => !deTarjetas.has(ficha))
    .flatMap((/** @type {Ficha} */ ficha) => {
      const titulos = [ficha.titulo_es, ficha.titulo_ca, ficha.titulo_alternativo_es, ficha.titulo_alternativo_ca]
        .filter(Boolean)
        .map((t) => normal(t).replace(/…$/u, ''));
      const empieza = (/** @type {string} */ valor) =>
        titulos.some((t) => valor?.startsWith(t) && !/[\p{L}\p{N}]/u.test(valor.charAt(t.length)));
      const elemento =
        todos.find((e) => empieza(normal(e.getAttribute('aria-label')))) ??
        todos.find((e) =>
          [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && empieza(normal(n.textContent))),
        );
      if (!elemento || elemento.closest('.ib-carta, .ib-tarjeta, .ib-bloque-tareas')) {
        return [];
      }
      const titulo = limpio(elemento.getAttribute('aria-label')) || limpio(elemento.textContent);
      return [{ elemento, titulo, ficha, fuente: null }];
    });
}

/** Las tarjetas con «Fuente» de una hoja, con su ficha. @param {Element} hoja @returns {Pieza[]} */
const tarjetasDe = (hoja) =>
  [...hoja.querySelectorAll('.ib-fuente-breve')].flatMap((fuente) => {
    const elemento = fuente.closest('article, li, section, .ib-tarjeta');
    const titulo = limpio(elemento?.querySelector('h1, h2, h3, h4, h5, h6')?.textContent);
    return elemento && titulo ? [{ elemento, titulo, ficha: fichaDe(titulo), fuente }] : [];
  });

/**
 * Las piezas de una hoja: sus tarjetas con «Fuente» y sus bloques, en el orden del informe.
 * @param {Element} hoja @param {Set<Ficha | null>} deTarjetas Las fichas de las tarjetas de todo el informe.
 */
function piezasDe(hoja, deTarjetas) {
  const piezas = [...tarjetasDe(hoja), ...bloquesDe(hoja, deTarjetas)];
  return piezas.sort((una, otra) =>
    una.elemento.compareDocumentPosition(otra.elemento) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
  );
}

/**
 * Un párrafo del apartado, encabezado por su rótulo en negrita («De dónde sale.»). Sin texto, nada.
 * @param {string} rotulo @param {string} texto @param {string} [clase]
 */
const parrafo = (rotulo, texto, clase = '') =>
  texto
    ? [
        crear(
          'p',
          clase ? { className: clase } : {},
          crear('b', { className: 'origen-datos-rotulo' }, rotulo),
          ` ${texto}`,
        ),
      ]
    : [];

/**
 * Un apartado, a todo el ancho: el número, el título y el tipo de dato en una línea; lo que enseña en tu informe, como
 * una cita; y tres párrafos breves: de dónde sale, qué hace Faro y cómo leerlo.
 * @param {Pieza} pieza @param {number} numero @param {Idioma} idioma @returns {HTMLElement}
 */
function apartado({ elemento, titulo, ficha, fuente }, numero, idioma) {
  const r = ROTULOS[idioma];
  const de = (/** @type {'tipo' | 'sale' | 'hace' | 'leer'} */ nombre) => limpio(ficha?.[`${nombre}_${idioma}`]);
  const respaldo = fuente ? limpio(fuente.getAttribute('title')) || limpio(fuente.textContent) : '';
  return crear(
    'article',
    { className: 'origen-datos-apartado' },
    crear(
      'header',
      {},
      crear('h4', {}, crear('span', { className: 'origen-datos-numero' }, String(numero).padStart(2, '0')), titulo),
      ...(de('tipo') ? [crear('p', { className: 'origen-datos-tipo' }, de('tipo'))] : []),
    ),
    ...parrafo(r.enTuInforme, fuente ? datoDe(elemento) : '', 'origen-datos-dato'),
    ...parrafo(r.sale, de('sale') || respaldo),
    ...parrafo(r.hace, de('hace')),
    ...parrafo(r.leer, de('leer')),
  );
}

/**
 * Los segmentos «Datos y fuentes de “…”», uno por hoja del informe, numerados seguidos: su título y sus apartados.
 * @param {HTMLElement} informe @param {Idioma} idioma @returns {Element[]}
 */
function segmentos(informe, idioma) {
  let numero = 0;
  const hojas = [...informe.querySelectorAll('.documento .hoja')];
  const deTarjetas = new Set(hojas.flatMap(tarjetasDe).map((t) => t.ficha));
  return hojas.flatMap((hoja) => {
    const apartados = piezasDe(hoja, deTarjetas).map((pieza) => {
      numero += 1;
      return apartado(pieza, numero, idioma);
    });
    if (!apartados.length) {
      return [];
    }
    const nombre = limpio(hoja.querySelector('h1, h2')?.textContent);
    return [crear('h3', {}, ROTULOS[idioma].seccion.replace('{0}', nombre)), ...apartados];
  });
}

/** Apartados generales (método, IA): cada uno, su título y un párrafo breve. @param {{ titulo: string, texto: string }[]} lista */
const generales = (lista) =>
  lista.map(({ titulo, texto: parrafo }) =>
    crear('section', { className: 'origen-datos-general' }, crear('h4', {}, titulo), crear('p', {}, parrafo)),
  );

/** La leyenda de los sellos. @param {Idioma} idioma */
function leyenda(idioma) {
  /** @type {{ sello: string, explicacion: string }[]} */
  const sellos = TEXTOS_DEL_ORIGEN[`leyenda_sellos_${idioma}`];
  return crear(
    'dl',
    { className: 'origen-datos-sellos' },
    ...sellos.flatMap(({ sello, explicacion }) => [crear('dt', {}, sello), crear('dd', {}, explicacion)]),
  );
}

/** Copias de los apartados de consulta del informe que son texto o tablas, abiertos. @param {HTMLElement} informe */
function notasDeMetodo(informe) {
  return [...informe.querySelectorAll(':scope > .ib-contexto')]
    .filter((a) => !a.querySelector('.ib-juicios, .ib-leer'))
    .map((a) => {
      const copia = /** @type {Element} */ (a.cloneNode(true));
      copia.removeAttribute('hidden');
      for (const desplegable of [...(copia.matches('details') ? [copia] : []), ...copia.querySelectorAll('details')]) {
        /** @type {HTMLDetailsElement} */ (desplegable).open = true;
      }
      return copia;
    });
}

/**
 * Una hoja A4 vacía, como las del informe laboral: la banda de arriba con el nombre de su bloque, el cuerpo y el pie
 * con la ocupación y el folio («2 / 7»), que escribe quien reparte las hojas.
 * @param {{ r: Rotulos, ocupacion: string }} comun @param {string} nombre @returns {HTMLElement}
 */
function hojaVacia({ r, ocupacion }, nombre) {
  return crear(
    'section',
    { className: 'hoja origen-datos-hoja' },
    crear(
      'div',
      { className: 'ib-banda origen-datos-banda' },
      crear('span', {}, crear('b', {}, r.banda)),
      crear('span', {}, nombre),
    ),
    crear('div', { className: 'origen-datos-cuerpo' }),
    crear(
      'footer',
      { className: 'hoja-pie origen-datos-pie' },
      crear('span', {}, ocupacion ? `${r.pie} · ${ocupacion}` : r.pie),
      crear('span', { className: 'origen-datos-folio' }),
    ),
  );
}

/** Lo que va con lo siguiente y no se queda solo al pie de una hoja. @param {Element} nodo */
const conElSiguiente = (nodo) => {
  nodo.setAttribute('data-con-el-siguiente', '');
  return nodo;
};

/**
 * @typedef {{ nombre: string, piezas: Element[] }} Bloque Un bloque empieza en hoja nueva; sus piezas se reparten.
 * Monta el informe del origen de los datos de un informe laboral ya pintado (o de su copia): sus bloques y cómo crear
 * una hoja vacía.
 * @param {HTMLElement} informe
 * @returns {{ idioma: Idioma, titulo: string, bloques: Bloque[], nuevaHoja: (nombre: string) => HTMLElement }}
 */
export function construirOrigen(informe) {
  /** @type {Idioma} */
  const idioma = informe.lang === 'ca' ? 'ca' : 'es';
  const r = ROTULOS[idioma];
  const ocupacion = (informe.getAttribute('data-titulo-pdf') ?? '').split('·').at(-1)?.trim() ?? '';
  const notas = notasDeMetodo(informe);
  /** @type {Bloque[]} */
  const bloques = [
    {
      nombre: r.datos,
      piezas: [
        crear('h2', {}, r.titulo),
        ...(ocupacion ? [conElSiguiente(crear('p', { className: 'origen-datos-ocupacion' }, ocupacion))] : []),
        crear('p', { className: 'origen-datos-entradilla' }, r.entradilla),
        ...segmentos(informe, idioma),
      ],
    },
    {
      nombre: r.metodo,
      piezas: [
        crear('h2', {}, r.metodo),
        ...generales(TEXTOS_DEL_ORIGEN[`como_calcula_faro_${idioma}`]),
        crear('h3', {}, r.sellos),
        leyenda(idioma),
        crear('h3', {}, r.ia),
        ...generales(TEXTOS_DEL_ORIGEN[`uso_de_la_ia_${idioma}`]),
        crear('p', { className: 'origen-datos-aviso' }, crear('b', {}, `${r.aviso} `), r.avisoTexto),
      ],
    },
  ];
  if (notas.length) {
    bloques.push({
      nombre: r.notas,
      piezas: [
        crear('h2', {}, r.notas),
        conElSiguiente(crear('p', { className: 'origen-datos-entradilla' }, r.notasEntradilla)),
        ...notas,
      ],
    });
  }
  return {
    idioma,
    titulo: `${r.titulo} · ${ocupacion}`,
    bloques,
    nuevaHoja: (nombre) => hojaVacia({ r, ocupacion }, nombre),
  };
}
