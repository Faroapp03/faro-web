// Las piezas que comparten las diapositivas de Cataluña (diapositivas.js) y las de la UE (diapositivas-ue.js): los
// textos, las cifras escritas, los umbrales de los titulares, la sección de cada capítulo y las tarjetas que se pintan
// igual en los dos dossieres.
import { crear } from '../dom.js';
import { conVersiones, traducible } from '../textos.js';
import { CODIGO_DE_LA_UE, CODIGO_PROPIO, numeroDelCapitulo, serieComparable } from './capitulos.js';
import { numeroEscrito, porcentajeEscrito } from './cifras.js';
import { s as svg } from './dibujo.js';
import { conTexto } from './ficha.js';
import { barraApilada, columnas } from './graficos-diapositiva.js';
import { NIVELES_DE_EXPOSICION, niveles } from './graficos-niveles.js';
import { TITULO_DEL_INDICE } from './seccion.js';
import { tarjetaDeInforme } from './tarjetas-informe.js';
import { miles, nombreDelGrupo, variacionEscrita } from './trabajo.js';

/**
 * @import { DatosGlobales } from './datos.js'
 * @import { ResumenCursos } from './cursos.js'
 * @import { Parte } from '../textos.js'
 * @typedef {{titulo: Parte, grafico: HTMLElement, lectura: Parte, fuente: Parte}} Prueba
 * @typedef {{id: string, tema: Parte, respuesta: Parte, explicacion: Parte, principal: {titulo: Parte,
 * grafico: HTMLElement}, fuente?: Parte, pruebas: Prueba[]}} Diapositiva
 * @typedef {{codigo: string, grupos: number, altos: number, niveles: number[],
 * ocupaciones: {nivel: number, es: string, ca: string}[]}} GrupoExpuesto
 */

export const CIEN = 100;
/** La ventaja mínima, en puntos, para afirmar que una cifra es mayor que otra (la misma regla que capitulos.js). */
export const MARGEN = 1;
/**
 * Cuántos grupos de ocupación se enseñan en la brecha salarial, los de diferencia más grande: tantos como grandes
 * grupos tiene la tarjeta del reparto, a su lado, para que las dos tengan las mismas filas.
 */
export const GRUPOS_CON_MAS_BRECHA = 9;
/** El gran grupo de la dirección y la gerencia, el de los empleos de oficina y los de los trabajos manuales (CNO-11). */
export const DIRECCION = '1';
export const OFICINA = '4';
export const MANUALES = Object.freeze(['6', '7', '8', '9']);
export const MUJERES = traducible('datos-globales.genero.mujeres');
export const HOMBRES = traducible('datos-globales.genero.hombres');

/** Los textos de las diapositivas, los mismos títulos en Cataluña y en la UE. */
export const t = (/** @type {string} */ clave, /** @type {Record<string, Parte>} */ valores = {}) =>
  traducible(`datos-globales.diapo.${clave}`, valores);
/** Los textos propios de la UE, donde su dato es otro que el de Cataluña. */
export const u = (/** @type {string} */ clave, /** @type {Record<string, Parte>} */ valores = {}) =>
  traducible(`datos-globales.diapo-ue.${clave}`, valores);
/** Un porcentaje con un decimal. */
export const pct = (/** @type {number} */ valor) => porcentajeEscrito(valor);
/** Un porcentaje sin decimales. */
export const pct0 = (/** @type {number} */ valor) => porcentajeEscrito(valor, 0);
/** Una cantidad en euros, con punto de millar y un espacio fijo antes del símbolo, como la escribe Cataluña. */
export const euros = (/** @type {number} */ valor) => `${miles(valor)}\u00a0€`;
/** Una cantidad en euros, con punto de millar y un espacio corriente antes del símbolo, como la escribe la UE. */
export const eurosUe = (/** @type {number} */ valor) => `${miles(valor)} €`;
/** La última cifra comparable de Cataluña en un indicador, o null. */
export const ultimo = (/** @type {DatosGlobales} */ datos, /** @type {string} */ id) =>
  serieComparable(datos, CODIGO_PROPIO, id).at(-1) ?? null;
/** La última cifra comparable de la UE en un indicador, o null. */
export const ultimoUe = (/** @type {DatosGlobales} */ datos, /** @type {string} */ id) =>
  serieComparable(datos, CODIGO_DE_LA_UE, id).at(-1) ?? null;

/** La flecha de avance de los botones de Faro, la misma que la de «Empezar». */
export function flecha() {
  const dibujo = svg('svg', { viewBox: '0 0 16 10', 'aria-hidden': 'true', focusable: 'false' });
  dibujo.append(svg('path', { d: 'M1 5h13M9.5 1.5 13 5l-3.5 3.5' }));
  return dibujo;
}

/** La tarjeta de una prueba: qué demuestra, el gráfico, una frase y la fuente. @param {string} clave @param {Prueba} prueba */
function tarjetaDePrueba(clave, { titulo, grafico, lectura, fuente }) {
  const visual = crear('div', { className: 'dg-diapo-grafico' }, grafico);
  return tarjetaDeInforme({ clave, capitulo: undefined, titulo, visual, significado: lectura, fuente });
}

/** El título de un capítulo: su número y su tema. @param {string} id @param {Parte} tema */
function tituloDelCapitulo(id, tema) {
  const titulo = crear(
    'h2',
    { id: `dg-${id}-titulo`, className: 'dg-titulo-apartado' },
    crear('span', { className: 'dg-capitulo-numero', textContent: numeroDelCapitulo(id) }),
    ' ',
    conTexto('span', {}, tema),
  );
  titulo.setAttribute('tabindex', '-1');
  return titulo;
}

/** La tarjeta que responde: el titular, la explicación, el gráfico principal y la fuente. @param {Diapositiva} d */
function tarjetaDeRespuesta(d) {
  return crear(
    'article',
    { className: 'dg-esencial-tarjeta dg-respuesta' },
    crear(
      'div',
      { className: 'dg-respuesta-texto' },
      conTexto('p', { className: 'dg-respuesta-rotulo' }, t('respuesta')),
      conTexto('p', { className: 'dg-respuesta-titular' }, d.respuesta),
      conTexto('p', { className: 'dg-respuesta-explicacion' }, d.explicacion),
    ),
    crear(
      'figure',
      { className: 'dg-respuesta-grafico' },
      conTexto('figcaption', { className: 'dg-diapo-titulo-grafico' }, d.principal.titulo),
      d.principal.grafico,
    ),
    // La fuente, abajo del todo y a todo el ancho. Sin fuente común cuando el gráfico ya la da fila a fila (la brecha).
    ...(d.fuente === undefined ? [] : [conTexto('p', { className: 'dg-esencial-pie dg-respuesta-pie' }, d.fuente)]),
  );
}

/**
 * La sección de un capítulo: número, tema, pregunta, la tarjeta que responde y las que lo demuestran. La pregunta es la
 * del capítulo de Cataluña salvo que la diapositiva traiga la suya (el dossier de la UE).
 * @param {Diapositiva & {pregunta?: Parte}} d
 */
export function seccionDe(d) {
  const { id } = d;
  const seccion = crear('section', { className: 'dg-capitulo dg-capitulo--diapo', id: `dg-${id}` });
  seccion.setAttribute('aria-labelledby', `dg-${id}-titulo`);
  const enlace = conTexto('a', {}, traducible('datos-globales.volver'));
  enlace.setAttribute('href', `#${TITULO_DEL_INDICE}`);
  enlace.dataset.dgSalto = '';
  seccion.append(
    tituloDelCapitulo(id, d.tema),
    crear(
      'div',
      { className: 'dg-capitulo-texto' },
      conTexto('p', { className: 'dg-pregunta' }, d.pregunta ?? t(`${id}.pregunta`)),
      crear(
        'div',
        { className: 'dg-diapo dg-esencial--informe' },
        tarjetaDeRespuesta(d),
        crear(
          'div',
          { className: 'dg-pruebas' },
          ...d.pruebas.map((prueba, i) => tarjetaDePrueba(`${id}-prueba-${i + 1}`, prueba)),
        ),
      ),
      crear('p', { className: 'dg-volver' }, enlace),
    ),
  );
  return seccion;
}

/**
 * La explicación del empleo: el gran grupo que más empleo gana y el que más pierde, si uno gana y otro pierde.
 * @param {{codigo: string, variacion: number}[]} porCambio los grandes grupos, del que más gana al que más pierde
 */
export function explicacionDelEmpleo(porCambio) {
  const sube = porCambio[0];
  const baja = porCambio.at(-1);
  return sube && baja && sube.variacion > 0 && baja.variacion < 0
    ? t('empleo.explicacion', {
        sube: nombreDelGrupo(sube.codigo),
        masSube: variacionEscrita(sube.variacion),
        baja: nombreDelGrupo(baja.codigo),
        masBaja: variacionEscrita(baja.variacion),
      })
    : t('empleo.explicacion.neutra');
}

/**
 * Las dos barras de la contratación, de cada 100: indefinidos frente a temporales y jornada completa frente a parcial.
 * @param {number} indefinidos @param {number} temporales @param {number} parcial
 */
export function pilaDeContratos(indefinidos, temporales, parcial) {
  return crear(
    'div',
    { className: 'dg-diapo-pila' },
    conTexto('p', { className: 'dg-diapo-subtitulo' }, t('contratacion.tipo')),
    barraApilada(
      [
        { etiqueta: t('contratacion.indefinidos'), valor: indefinidos, tono: 'propio' },
        { etiqueta: t('contratacion.temporales'), valor: temporales, tono: 'gris' },
      ],
      pct,
      t('contratacion.tipo'),
    ),
    conTexto('p', { className: 'dg-diapo-subtitulo' }, t('contratacion.jornada')),
    barraApilada(
      [
        { etiqueta: t('contratacion.completa'), valor: CIEN - parcial, tono: 'propio' },
        { etiqueta: t('contratacion.parcial'), valor: parcial, tono: 'gris' },
      ],
      pct,
      t('contratacion.jornada'),
    ),
  );
}

/** El enlace a los cursos de IA, con cuántos hay si se conocen. @param {ResumenCursos | null} cursos */
export function enlaceACursos(cursos) {
  return crear(
    'a',
    { href: 'cursos.html', className: 'dg-diapo-enlace' },
    conTexto('span', {}, t(cursos ? 'uso.cursos' : 'uso.cursos.sin', { n: cursos?.total ?? 0 })),
    flecha(),
  );
}

/**
 * Los grandes grupos con ocupaciones, del más expuesto a la IA al menos, por su nivel medio de exposición.
 * @template {GrupoExpuesto} Grupo @param {Grupo[]} grupos @returns {Grupo[]}
 */
export function ordenPorExposicion(grupos) {
  const media = (/** @type {number[]} */ n) =>
    n.reduce((suma, cuenta, i) => suma + cuenta * (i + 1), 0) / (n.reduce((suma, cuenta) => suma + cuenta, 0) || 1);
  return [...grupos].filter(({ grupos: g }) => g > 0).sort((a, b) => media(b.niveles) - media(a.niveles));
}

/** Los rótulos del gráfico de la exposición y de su cartel de ocupaciones. */
function rotulosDeExposicion() {
  const grado = (/** @type {number} */ nivel) => t(`exposicion.grado.${nivel}`);
  return {
    menos: t('exposicion.menos'),
    mas: t('exposicion.mas'),
    nota: t('exposicion.nota'),
    nombre: t('exposicion.principal'),
    cartel: {
      exposicion: (/** @type {number} */ nivel) => t('exposicion.cartel.nivel', { grado: grado(nivel), nivel }),
      cuenta: (/** @type {number} */ n, /** @type {number} */ de) =>
        t(`exposicion.cartel.${n === 1 ? 'una' : 'varias'}`, { n, total: de }),
      boton: (
        /** @type {Parte} */ grupo,
        /** @type {number} */ nivel,
        /** @type {number} */ n,
        /** @type {number} */ de,
      ) => t(`exposicion.boton.${n === 1 ? 'una' : 'varias'}`, { grupo, grado: grado(nivel), n, total: de }),
      cerrar: t('exposicion.cerrar'),
    },
  };
}

/** El gráfico de la exposición: una fila por gran grupo, con sus ocupaciones en cada nivel. @param {GrupoExpuesto[]} orden */
export function graficoDeExposicion(orden) {
  return niveles(
    orden.map(({ codigo, niveles: n, ocupaciones }) => ({
      etiqueta: nombreDelGrupo(codigo),
      niveles: n,
      ocupaciones: ocupaciones.map((o) => ({ nivel: o.nivel, nombre: conVersiones({ es: o.es, ca: o.ca }) })),
    })),
    rotulosDeExposicion(),
  );
}

/**
 * La tarjeta de los niveles: cuántas ocupaciones hay en cada nivel de exposición, sumados todos los grandes grupos, y
 * qué parte está en los dos más bajos.
 * @param {GrupoExpuesto[]} grupos @param {(valor: number) => string} escribir @param {Parte} fuente @returns {Prueba}
 */
export function pruebaDeLosNiveles(grupos, escribir, fuente) {
  const total = grupos.reduce((suma, { grupos: g }) => suma + g, 0);
  const porNivel = Array.from({ length: NIVELES_DE_EXPOSICION }, (_, i) =>
    grupos.reduce((suma, { niveles: n }) => suma + (n[i] ?? 0), 0),
  );
  const bajos = (((porNivel[0] ?? 0) + (porNivel[1] ?? 0)) / (total || 1)) * CIEN;
  return {
    titulo: t('exposicion.niveles.titulo', { parte: numeroEscrito(bajos, 0) }),
    grafico: columnas(
      porNivel.map((n, i) => ({ etiqueta: t('exposicion.nivel', { n: i + 1 }), valor: n, tono: `nivel-${i + 1}` })),
      escribir,
    ),
    lectura: t('exposicion.niveles.lectura', { total }),
    fuente,
  };
}

/** Cómo están las mujeres frente a los hombres en una cifra: «mas», «menos» o «igual». @param {number} mujeres @param {number} hombres */
export function comoEstanEllas(mujeres, hombres) {
  if (mujeres > hombres) {
    return 'mas';
  }
  return mujeres < hombres ? 'menos' : 'igual';
}
