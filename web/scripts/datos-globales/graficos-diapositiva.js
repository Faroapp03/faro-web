// Los gráficos de las diapositivas de «Datos globales · Cataluña». Cada uno dibuja una idea, no una lista de cifras:
// qué sube y qué baja (barras divergentes), cómo se reparte un todo (barra apilada), una escalera (columnas), cómo
// cambia en el tiempo (líneas, en graficos-lineas.js), cuánto expone la IA a cada trabajo (niveles, en
// graficos-niveles.js), mujeres frente a hombres (cuadro sinóptico y reparto) y cuánto dura algo dentro de un año (tira
// de meses). Son HTML y CSS, salvo las líneas (SVG): el texto se lee y se traduce como el resto de la página, y cada
// marca lleva su cifra en `title` al pasar por encima. Los colores salen de las variables de la página
// (datos-globales-cataluna.css), nunca de aquí.
import { crear } from '../dom.js';
import { escribirAtributo } from '../idioma.js';
import { s as svg } from './dibujo.js';
import { conTexto } from './ficha.js';

/** @import { Parte } from '../textos.js' */

const CIEN = 100;
/** Los meses de un año: la tira de meses tiene una casilla por mes. */
export const MESES_POR_ANIO = 12;
/** Los días de un año, para contar en meses una duración en días. */
export const DIAS_POR_ANIO = 365;

/** Un porcentaje de ancho o alto entre 0 y 100. @param {number} valor @param {number} maximo */
export const parte = (valor, maximo) => `${Math.max(0, Math.min(1, maximo > 0 ? valor / maximo : 0)) * CIEN}%`;

/** El contenedor de un gráfico, con su nombre para lectores de pantalla. @param {string} clase @param {Parte} [nombre] */
export function lienzo(clase, nombre) {
  const caja = crear('div', { className: `dg-g ${clase}` });
  if (nombre) {
    caja.setAttribute('role', 'group');
    escribirAtributo(caja, 'aria-label', nombre);
  }
  return caja;
}

/**
 * Barras que crecen a izquierda (caídas) y a derecha (subidas) desde una línea central.
 * @param {{etiqueta: Parte, valor: number}[]} filas @param {(valor: number) => string} escribir @param {Parte} [nombre]
 */
export function barrasDivergentes(filas, escribir, nombre) {
  const tope = Math.max(...filas.map(({ valor }) => Math.abs(valor))) || 1;
  const caja = lienzo('dg-g-divergente', nombre);
  for (const { etiqueta, valor } of filas) {
    const barra = crear('span', {
      className: `dg-g-barra ${valor < 0 ? 'dg-g-baja' : 'dg-g-sube'}`,
      title: escribir(valor),
    });
    barra.style.setProperty('--ancho', parte(Math.abs(valor), tope * 2));
    caja.append(
      crear(
        'div',
        { className: 'dg-g-fila' },
        conTexto('span', { className: 'dg-g-etiqueta' }, etiqueta),
        crear('span', { className: 'dg-g-pista' }, barra),
        crear('strong', { className: 'dg-g-valor', textContent: escribir(valor) }),
      ),
    );
  }
  return caja;
}

/** La leyenda de la barra partida, en dos columnas, cuando algún nombre no cabe bajo su tramo. */
const LEYENDA_EN_REJILLA = 'dg-g-apilada-leyenda--rejilla';
/** Los píxeles libres que necesita un nombre bajo su tramo para no quedar pegado al siguiente. */
const HOLGURA_DE_LA_LEYENDA = 4;

/**
 * Un todo repartido en partes, en una sola barra: cada parte con su nombre y su cifra debajo, empezando donde empieza
 * su tramo. Si un tramo es tan estrecho que su nombre no cabe debajo, los nombres se ordenan en dos columnas; se
 * vuelve a medir cada vez que cambia el ancho.
 * @param {{etiqueta: Parte, valor: number, tono: string}[]} partes @param {(valor: number) => string} escribir
 * @param {Parte} [nombre]
 */
export function barraApilada(partes, escribir, nombre) {
  const total = partes.reduce((suma, { valor }) => suma + valor, 0) || 1;
  const barra = crear('div', { className: 'dg-g-apilada-barra' });
  const leyenda = crear('div', { className: 'dg-g-apilada-leyenda' });
  for (const { etiqueta, valor, tono } of partes) {
    const tramo = crear('span', { className: `dg-g-tramo dg-g-${tono}`, title: escribir(valor) });
    tramo.style.setProperty('--ancho', parte(valor, total));
    barra.append(tramo);
    const nota = crear(
      'span',
      { className: `dg-g-apilada-nota dg-g-${tono}` },
      crear('strong', { textContent: escribir(valor) }),
      conTexto('span', {}, etiqueta),
    );
    nota.style.setProperty('--ancho', parte(valor, total));
    leyenda.append(nota);
  }
  const caja = lienzo('dg-g-apilada', nombre);
  caja.append(barra, leyenda);
  if (typeof ResizeObserver !== 'undefined') {
    let anchoMedido = -1;
    new ResizeObserver(() => {
      if (caja.clientWidth === anchoMedido) {
        return;
      }
      anchoMedido = caja.clientWidth;
      leyenda.classList.remove(LEYENDA_EN_REJILLA);
      // El ancho del propio texto (no el de su caja, que ocupa toda la nota): con la holgura, ¿cabe bajo su tramo?
      const anchoDelTexto = (/** @type {Element} */ texto) => {
        const rango = document.createRange();
        rango.selectNodeContents(texto);
        return rango.getBoundingClientRect().width;
      };
      const noCabe = [...leyenda.children].some((nota) =>
        [...nota.children].some((texto) => anchoDelTexto(texto) + HOLGURA_DE_LA_LEYENDA > nota.clientWidth),
      );
      leyenda.classList.toggle(LEYENDA_EN_REJILLA, noCabe);
    }).observe(caja);
  }
  return caja;
}

/**
 * Columnas de abajo arriba, con su cifra justo encima y su nombre debajo: una escalera o una comparación de pocas
 * cifras. Todas comparten la misma base aunque un nombre ocupe dos líneas.
 * @param {{etiqueta: Parte, valor: number, tono?: string}[]} filas @param {(valor: number) => string} escribir
 * @param {Parte} [nombre]
 */
export function columnas(filas, escribir, nombre) {
  const tope = Math.max(...filas.map(({ valor }) => valor)) || 1;
  const caja = lienzo('dg-g-columnas', nombre);
  caja.style.setProperty('--columnas', String(filas.length));
  for (const { etiqueta, valor, tono = 'propio' } of filas) {
    const columna = crear('span', { className: `dg-g-columna dg-g-${tono}`, title: escribir(valor) });
    columna.style.setProperty('--fraccion', String(Math.max(0, Math.min(1, valor / tope))));
    caja.append(
      crear(
        'div',
        { className: 'dg-g-celda' },
        crear(
          'span',
          { className: 'dg-g-hueco' },
          crear('strong', { className: 'dg-g-valor', textContent: escribir(valor) }),
          columna,
        ),
        conTexto('span', { className: 'dg-g-etiqueta' }, etiqueta),
      ),
    );
  }
  return caja;
}

/** El anillo de una rosquilla, en su propio lienzo de 42 × 42: radio y giro para que empiece arriba. */
const ROSQUILLA = Object.freeze({ lado: 42, radio: 15.9, giro: 25 });

/**
 * Una parte de cada 100 en un anillo por fila: el anillo claro es el 100 de esa fila y el tramo de color, su parte. En
 * el centro, la cifra; debajo, de qué es y su nombre. Sirve para comparar tasas de grupos distintos, cada una sobre su
 * propio 100, sin sumarlas (no son partes de un mismo todo).
 * @param {{etiqueta: Parte, valor: number, tono?: string}[]} filas @param {(valor: number) => string} escribir
 * @param {{cuenta: Parte, nombre?: Parte}} rotulos
 */
export function rosquillas(filas, escribir, { cuenta, nombre }) {
  const caja = lienzo('dg-g-rosquillas', nombre);
  caja.style.setProperty('--columnas', String(filas.length));
  const { lado, radio, giro } = ROSQUILLA;
  for (const { etiqueta, valor, tono = 'propio' } of filas) {
    const dibujo = svg('svg', { viewBox: `0 0 ${lado} ${lado}`, 'aria-hidden': 'true' });
    const centro = { cx: lado / 2, cy: lado / 2, r: radio };
    const parteLlena = Math.max(0, Math.min(CIEN, valor));
    dibujo.append(
      svg('circle', { class: 'dg-g-rosquilla-pista', ...centro }),
      svg('circle', {
        class: 'dg-g-rosquilla-parte',
        ...centro,
        pathLength: CIEN,
        'stroke-dasharray': `${parteLlena} ${CIEN - parteLlena}`,
        'stroke-dashoffset': giro,
      }),
    );
    caja.append(
      crear(
        'div',
        { className: `dg-g-rosquilla dg-g-${tono}`, title: escribir(valor) },
        crear(
          'span',
          { className: 'dg-g-rosquilla-anillo' },
          dibujo,
          crear('strong', { textContent: escribir(valor) }),
        ),
        conTexto('span', { className: 'dg-g-rosquilla-cuenta' }, cuenta),
        conTexto('span', { className: 'dg-g-etiqueta' }, etiqueta),
      ),
    );
  }
  return caja;
}

/**
 * Barras horizontales sencillas, todas en la misma escala. Un porcentaje se dibuja sobre 100 (`maximo`), nunca sobre
 * la cifra mayor: si no, el dato más alto llenaría la barra como si fuera el total.
 * @param {{etiqueta: Parte, valor: number, tono?: string}[]} filas
 * @param {(valor: number) => Parte} escribir la cifra de cada barra, ya escrita o traducible («48,4 millones»)
 * @param {{maximo?: number, nombre?: Parte}} [opciones]
 */
export function barras(filas, escribir, { maximo, nombre } = {}) {
  const tope = maximo ?? (Math.max(...filas.map(({ valor }) => valor)) || 1);
  const caja = lienzo('dg-g-barras', nombre);
  for (const { etiqueta, valor, tono = 'propio' } of filas) {
    const barra = crear('span', { className: `dg-g-barra dg-g-${tono}` });
    escribirAtributo(barra, 'title', escribir(valor));
    barra.style.setProperty('--ancho', parte(valor, tope));
    caja.append(
      crear(
        'div',
        { className: 'dg-g-fila' },
        conTexto('span', { className: 'dg-g-etiqueta' }, etiqueta),
        conTexto('strong', { className: 'dg-g-valor' }, escribir(valor)),
        crear('span', { className: 'dg-g-pista' }, barra),
      ),
    );
  }
  return caja;
}

/**
 * Mujeres frente a hombres, indicador a indicador: cada fila con sus dos barras en su propia escala y la brecha vista
 * desde las mujeres. La pastilla violeta da el tamaño de la diferencia; debajo, una frase dice cómo están ellas
 * («ellas cobran menos»). El color no va solo: en cada fila, mujeres arriba y hombres abajo, como en la leyenda, y cada
 * cifra lleva su nombre para los lectores de pantalla.
 * @param {{indicador: Parte, mujeres: number, hombres: number, escribir: (valor: number) => string,
 * diferencia: Parte, lectura: Parte, ambito: Parte}[]} filas
 * @param {{mujeres: Parte, hombres: Parte, diferencia: Parte, nombre?: Parte}} rotulos
 */
export function cuadroSinoptico(filas, { mujeres, hombres, diferencia, nombre }) {
  const caja = lienzo('dg-g-sinoptico', nombre);
  caja.append(
    crear(
      'p',
      { className: 'dg-g-leyenda' },
      crear('span', { className: 'dg-g-clave dg-g-mujeres' }, conTexto('span', {}, mujeres)),
      crear('span', { className: 'dg-g-clave dg-g-hombres' }, conTexto('span', {}, hombres)),
      conTexto('span', { className: 'dg-g-leyenda-diferencia' }, diferencia),
    ),
  );
  for (const fila of filas) {
    const tope = Math.max(fila.mujeres, fila.hombres) || 1;
    const par = (/** @type {'mujeres' | 'hombres'} */ quien) => {
      const barra = crear('span', { className: `dg-g-barra dg-g-${quien}`, title: fila.escribir(fila[quien]) });
      barra.style.setProperty('--ancho', parte(fila[quien], tope));
      return crear(
        'span',
        { className: 'dg-g-par' },
        conTexto('span', { className: 'solo-lectores' }, quien === 'mujeres' ? mujeres : hombres),
        crear('span', { className: 'dg-g-pista' }, barra),
        crear('strong', { textContent: fila.escribir(fila[quien]) }),
      );
    };
    caja.append(
      crear(
        'div',
        { className: 'dg-g-fila' },
        crear(
          'span',
          { className: 'dg-g-indicador' },
          conTexto('span', {}, fila.indicador),
          conTexto('small', {}, fila.ambito),
        ),
        crear('span', { className: 'dg-g-pares' }, par('mujeres'), par('hombres')),
        diferenciaDe(fila),
      ),
    );
  }
  return caja;
}

/**
 * La brecha de una fila del cuadro sinóptico: el tamaño en la pastilla violeta y, debajo, cómo están ellas.
 * @param {{diferencia: Parte, lectura: Parte}} fila
 */
function diferenciaDe({ diferencia, lectura }) {
  return crear(
    'span',
    { className: 'dg-g-diferencia dg-g-mujeres' },
    conTexto('strong', { className: 'dg-g-diferencia-cifra' }, diferencia),
    conTexto('small', {}, lectura),
  );
}

/**
 * Cómo se reparten mujeres y hombres en cada grupo: una barra al 100 % por grupo, con la cifra de las mujeres dentro y
 * la de los hombres fuera, en la columna de la derecha, donde siempre cabe. Cada cifra lleva su nombre para los lectores
 * de pantalla.
 * @param {{etiqueta: Parte, mujeres: number}[]} filas @param {(valor: number) => string} escribir
 * @param {{mujeres: Parte, hombres: Parte, nombre?: Parte}} rotulos
 */
export function reparto(filas, escribir, { mujeres, hombres, nombre }) {
  const caja = lienzo('dg-g-reparto', nombre);
  caja.append(
    crear(
      'p',
      { className: 'dg-g-leyenda' },
      crear('span', { className: 'dg-g-clave dg-g-mujeres' }, conTexto('span', {}, mujeres)),
      crear('span', { className: 'dg-g-clave dg-g-hombres' }, conTexto('span', {}, hombres)),
    ),
  );
  for (const { etiqueta, mujeres: parteMujeres } of filas) {
    const ellas = crear('span', { className: 'dg-g-tramo dg-g-mujeres' });
    ellas.style.setProperty('--ancho', parte(parteMujeres, CIEN));
    const ellos = crear('span', { className: 'dg-g-tramo dg-g-hombres' });
    ellos.style.setProperty('--ancho', parte(CIEN - parteMujeres, CIEN));
    caja.append(
      crear(
        'div',
        { className: 'dg-g-fila' },
        conTexto('span', { className: 'dg-g-etiqueta' }, etiqueta),
        crear(
          'span',
          { className: 'dg-g-reparto-barra' },
          ellas,
          ellos,
          conTexto('span', { className: 'solo-lectores' }, mujeres),
          crear('strong', { className: 'dg-g-reparto-cifra', textContent: escribir(parteMujeres) }),
        ),
        conTexto('span', { className: 'solo-lectores' }, hombres),
        crear('strong', { className: 'dg-g-fuera', textContent: escribir(CIEN - parteMujeres) }),
      ),
    );
  }
  return caja;
}

/**
 * Una parte de un todo que vale 100 %, fila a fila: la barra entera es el 100 % (el salario de los hombres), el tramo
 * lleno es la parte (el de las mujeres), con su cifra dentro, y el tramo claro, lo que falta para llegar al 100 %, con
 * su cifra fuera, en la columna de la derecha: un tramo estrecho no tiene sitio para ella. Cada cifra lleva su nombre
 * para los lectores de pantalla.
 * @param {{etiqueta: Parte, valor: number}[]} filas el valor de cada fila, de 0 a 100
 * @param {(valor: number) => string} escribir @param {{parte: Parte, resto: Parte, nombre?: Parte}} rotulos
 */
export function partesDeCien(filas, escribir, { parte: nombreDeLaParte, resto, nombre }) {
  const caja = lienzo('dg-g-cien', nombre);
  caja.append(
    crear(
      'p',
      { className: 'dg-g-leyenda' },
      crear('span', { className: 'dg-g-clave dg-g-mujeres' }, conTexto('span', {}, nombreDeLaParte)),
      crear('span', { className: 'dg-g-clave dg-g-mujeres-suave' }, conTexto('span', {}, resto)),
    ),
  );
  for (const { etiqueta, valor } of filas) {
    const lleno = crear('span', { className: 'dg-g-cien-parte', textContent: escribir(valor), title: escribir(valor) });
    lleno.style.setProperty('--ancho', parte(valor, CIEN));
    const hueco = crear('span', { className: 'dg-g-cien-resto' });
    hueco.style.setProperty('--ancho', parte(CIEN - valor, CIEN));
    caja.append(
      crear(
        'div',
        { className: 'dg-g-fila' },
        conTexto('span', { className: 'dg-g-etiqueta' }, etiqueta),
        crear(
          'span',
          { className: 'dg-g-cien-barra' },
          conTexto('span', { className: 'solo-lectores' }, nombreDeLaParte),
          lleno,
          hueco,
        ),
        conTexto('span', { className: 'solo-lectores' }, resto),
        crear('strong', { className: 'dg-g-fuera', textContent: `−${escribir(CIEN - valor)}` }),
      ),
    );
  }
  return caja;
}

/**
 * Cuánto dura algo dentro de un año: doce casillas, una por mes, llenas hasta la duración.
 * @param {number} dias @param {{rotulo: Parte, nombre?: Parte}} textos
 */
export function tiraDeMeses(dias, { rotulo, nombre }) {
  const diasPorMes = DIAS_POR_ANIO / MESES_POR_ANIO;
  const meses = dias / diasPorMes;
  const caja = lienzo('dg-g-meses', nombre);
  const tira = crear('span', { className: 'dg-g-meses-tira' });
  for (let mes = 0; mes < MESES_POR_ANIO; mes += 1) {
    const casilla = crear('i', {});
    casilla.style.setProperty('--lleno', parte(Math.max(0, Math.min(1, meses - mes)), 1));
    tira.append(casilla);
  }
  caja.append(tira, conTexto('p', { className: 'dg-g-meses-rotulo' }, rotulo));
  return caja;
}
