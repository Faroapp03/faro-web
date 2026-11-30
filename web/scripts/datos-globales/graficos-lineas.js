// Las líneas en el tiempo de las diapositivas de «Datos globales» (graficos-diapositiva.js tiene los demás gráficos):
// un SVG que se estira al ancho de su tarjeta, con las cifras, las notas y el eje en HTML encima, para que el texto se
// lea y se traduzca como el resto de la página.
import { crear } from '../dom.js';
import { s as svg } from './dibujo.js';
import { conTexto } from './ficha.js';
import { lienzo, parte } from './graficos-diapositiva.js';

/** @import { Parte } from '../textos.js' */

/** Ancho y alto del lienzo de las líneas, en unidades del viewBox: el SVG se estira al ancho de su tarjeta. */
const LIENZO = Object.freeze({ ancho: 600, alto: 220, margen: 14 });

/**
 * @typedef {{nombre: Parte, valores: number[], tono: string, discontinua?: boolean,
 * rotular?: 'final' | 'todos' | 'extremos'}} SerieDeLineas
 * @typedef {{minimo: number, maximo: number, marcas: number[]}} EscalaDeLineas
 * @typedef {{indice: number, texto: Parte, encima?: boolean}} NotaDeLineas
 * @typedef {{minimo: number, x: (i: number) => number, y: (valor: number) => number}} PlanoDeLineas
 */

/** Coloca un elemento de la capa de cifras en un punto del lienzo. @param {HTMLElement} elemento @param {number} x @param {number} y */
function enElPunto(elemento, x, y) {
  elemento.style.setProperty('--x', parte(x, LIENZO.ancho));
  elemento.style.setProperty('--y', parte(y, LIENZO.alto));
  return elemento;
}

/**
 * La escala vertical (la propia o desde el cero) y la posición de cada marca de tiempo en el lienzo.
 * @param {SerieDeLineas[]} series @param {number} cuantas @param {EscalaDeLineas | undefined} escala @returns {PlanoDeLineas}
 */
function planoDeLineas(series, cuantas, escala) {
  const { ancho, alto, margen } = LIENZO;
  const todos = series.flatMap(({ valores }) => valores);
  const conCero = Math.min(...todos) < 0 || Math.max(...todos) <= 0;
  const minimo = escala?.minimo ?? (conCero ? Math.min(0, ...todos) : 0);
  const maximo = escala?.maximo ?? Math.max(0, ...todos);
  const rango = maximo - minimo || 1;
  return {
    minimo,
    x: (i) => margen + (i * (ancho - margen * 2)) / Math.max(1, cuantas - 1),
    y: (valor) => margen + ((maximo - valor) * (alto - margen * 2)) / rango,
  };
}

/**
 * Las líneas guía de una escala propia, cada una con su cifra; sin escala, solo la línea del cero.
 * @param {SVGElement} dibujo @param {HTMLElement} capa @param {EscalaDeLineas | undefined} escala @param {PlanoDeLineas} plano
 */
function guias(dibujo, capa, escala, { minimo, y }) {
  if (!escala) {
    dibujo.append(svg('line', { class: 'dg-g-cero', x1: 0, x2: LIENZO.ancho, y1: y(0), y2: y(0) }));
    return;
  }
  for (const marca of escala.marcas) {
    const clase = marca === minimo ? 'dg-g-cero' : 'dg-g-rejilla';
    dibujo.append(svg('line', { class: clase, x1: 0, x2: LIENZO.ancho, y1: y(marca), y2: y(marca) }));
    capa.append(enElPunto(crear('span', { className: 'dg-g-escala', textContent: String(marca) }), 0, y(marca)));
  }
}

/** Los puntos de una serie, para un polyline o un polygon. @param {number[]} valores @param {PlanoDeLineas} plano */
const contorno = (valores, { x, y }) =>
  valores.map((valor, i) => `${x(i).toFixed(1)},${y(valor).toFixed(1)}`).join(' ');

/** El área suave bajo una serie, hasta el suelo de la escala. @param {SerieDeLineas} serie @param {PlanoDeLineas} plano */
function areaBajo({ valores, tono }, plano) {
  const suelo = plano.y(plano.minimo).toFixed(1);
  const desde = `${plano.x(0).toFixed(1)},${suelo}`;
  const hasta = `${plano.x(valores.length - 1).toFixed(1)},${suelo}`;
  return svg('polygon', { class: `dg-g-area dg-g-${tono}`, points: `${desde} ${contorno(valores, plano)} ${hasta}` });
}

/** Si un punto lleva su cifra: todos, solo el último o el primero y el último. @param {string} rotular @param {number} i @param {number} ultimo */
const llevaCifra = (rotular, i, ultimo) => rotular === 'todos' || i === ultimo || (rotular === 'extremos' && i === 0);

/** La clase del primer y del último punto, que alinean su cifra hacia dentro. @param {number} i @param {number} ultimo */
function extremoDeLaSerie(i, ultimo) {
  if (i === ultimo) {
    return ' dg-g-ultimo';
  }
  return i === 0 ? ' dg-g-primero' : '';
}

/**
 * Las cifras de una serie sobre sus puntos. Las de la primera serie van encima y las de las demás, debajo; en el último
 * punto, encima va la de la serie que acaba más arriba. Con `rotular: 'extremos'`, la primera y la última, simétricas.
 * @param {SerieDeLineas} serie
 * @param {{orden: number, acabaArriba: number, plano: PlanoDeLineas, marcas: string[], escribir: (valor: number) => string}} contexto
 * @returns {HTMLElement[]}
 */
function cifrasDeLaSerie({ valores, tono, rotular = 'final' }, { orden, acabaArriba, plano, marcas, escribir }) {
  const ultimo = valores.length - 1;
  return valores.flatMap((valor, i) => {
    if (!llevaCifra(rotular, i, ultimo)) {
      return [];
    }
    const encimaDeTodas = i === ultimo ? orden === acabaArriba : orden === 0;
    const abajo = !encimaDeTodas;
    const rotulo = crear('span', {
      className: `dg-g-punto dg-g-${tono}${extremoDeLaSerie(i, ultimo)}${abajo ? ' dg-g-abajo' : ''}`,
      title: `${marcas[i] ?? ''}: ${escribir(valor)}`,
    });
    rotulo.append(crear('strong', { textContent: escribir(valor) }));
    return [enElPunto(rotulo, plano.x(i), plano.y(valor))];
  });
}

/**
 * Las notas junto a los puntos de la primera serie: debajo, con un punto gris; o encima de la cifra del último punto.
 * @param {NotaDeLineas[]} notas @param {number[]} valores @param {PlanoDeLineas} plano @returns {HTMLElement[]}
 */
function notasDeLaSerie(notas, valores, plano) {
  return notas.flatMap(({ indice, texto, encima = false }) => {
    const valor = valores[indice];
    if (valor === undefined) {
      return [];
    }
    const [x, y] = [plano.x(indice), plano.y(valor)];
    const nota = enElPunto(
      conTexto('span', { className: `dg-g-nota${encima ? ' dg-g-nota--encima' : ''}` }, texto),
      x,
      y,
    );
    return encima
      ? [nota]
      : [enElPunto(crear('span', { className: 'dg-g-punto dg-g-gris dg-g-punto--nota' }), x, y), nota];
  });
}

/** La leyenda: una clave por serie. @param {SerieDeLineas[]} series */
function leyendaDeLasSeries(series) {
  return crear(
    'p',
    { className: 'dg-g-leyenda' },
    ...series.map(({ nombre: serie, tono, discontinua }) =>
      crear(
        'span',
        { className: `dg-g-clave dg-g-${tono}${discontinua ? ' dg-g-discontinua' : ''}` },
        conTexto('span', {}, serie),
      ),
    ),
  );
}

/**
 * Líneas en el tiempo, en un solo eje: la línea del cero (si entra en la escala), las series y su nombre al final.
 * Las series discontinuas son las de referencia. Las etiquetas del eje de tiempo van en HTML debajo.
 * Con `escala`, el eje va de su mínimo a su máximo (no desde cero) con una línea guía y su cifra en cada marca, para
 * que un cambio de pocos puntos se vea; `area` sombrea bajo la primera serie; `notas` escribe un texto corto junto a
 * un punto de la primera serie; `leyenda: false` la quita cuando solo hay una serie y el título ya la nombra.
 * @param {{marcas: string[], series: SerieDeLineas[], escribir: (valor: number) => string, nombre?: Parte,
 * ejes?: string[], escala?: EscalaDeLineas, area?: boolean, leyenda?: boolean, notas?: NotaDeLineas[]}} grafico
 */
export function lineas({
  marcas,
  series,
  escribir,
  nombre,
  ejes = [],
  escala,
  area = false,
  leyenda = true,
  notas = [],
}) {
  const plano = planoDeLineas(series, marcas.length, escala);
  const dibujo = svg('svg', {
    viewBox: `0 0 ${LIENZO.ancho} ${LIENZO.alto}`,
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
  const capa = crear('div', { className: 'dg-g-lineas-capa' });
  guias(dibujo, capa, escala, plano);
  const [primera] = series;
  if (area && primera) {
    dibujo.append(areaBajo(primera, plano));
  }
  const finales = series.map(({ valores }) => valores.at(-1) ?? 0);
  const acabaArriba = finales.indexOf(Math.max(...finales));
  series.forEach((serie, orden) => {
    const clase = `dg-g-linea dg-g-${serie.tono}${serie.discontinua ? ' dg-g-discontinua' : ''}`;
    dibujo.append(
      svg('polyline', { class: clase, points: contorno(serie.valores, plano), 'vector-effect': 'non-scaling-stroke' }),
    );
    capa.append(...cifrasDeLaSerie(serie, { orden, acabaArriba, plano, marcas, escribir }));
  });
  capa.append(...notasDeLaSerie(notas, primera?.valores ?? [], plano));
  const extremos = ejes.length ? ejes : [marcas[0] ?? '', marcas.at(-1) ?? ''];
  const eje = crear('p', { className: 'dg-g-eje' }, ...extremos.map((marca) => crear('span', { textContent: marca })));
  const caja = lienzo(`dg-g-lineas${escala ? ' dg-g-lineas--escala' : ''}`, nombre);
  caja.append(
    ...(leyenda ? [leyendaDeLasSeries(series)] : []),
    crear('div', { className: 'dg-g-lineas-lienzo' }, dibujo, capa),
    eje,
  );
  return caja;
}
