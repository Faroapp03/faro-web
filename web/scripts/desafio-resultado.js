// La pantalla final del desafío «¿Cuánto sabes de IA?» (desafio-ia.js). Arriba, un anillo que se llena mientras la
// cifra del centro cuenta hasta los aciertos; a su lado, un titular según el nivel, su valoración y tres cifras
// (aciertos, fallos y porcentaje). Debajo, una fila por parte de la guía con un punto por pregunta (verde si se acertó,
// rojo si no), cuántas se acertaron y, si hubo fallos, el enlace «Repasar» a esa parte. Al final, un desplegable con
// cada pregunta fallada: la respuesta elegida, la correcta y su porqué. Con un pleno, una salva corta de confeti, que no
// sale si el sistema pide menos movimiento. Todo se escribe con claves de los diccionarios, así que cambia de idioma con
// la página; no guarda nada.

import { crear } from './dom.js';
import { escribir } from './idioma.js';
import { traducible } from './textos.js';

/**
 * Lo que el resultado necesita de cada pregunta y de cada opción (las piezas de desafio-ia.js).
 * @typedef {{ clave: string, porque: string, correcta: boolean }} OpcionDelResultado
 * @typedef {{ enunciado: string, opciones: OpcionDelResultado[], repaso: string, repasoTexto: string }} PreguntaDelResultado
 * @typedef {{ preguntas: PreguntaDelResultado[], resultados: boolean[], elegidas: OpcionDelResultado[] }} Partida
 */
/**
 * Las piezas de la pantalla del resultado que cambian con cada partida.
 * @typedef {Object} PiezasDelResultado
 * @property {HTMLElement} elemento
 * @property {ReturnType<typeof crearAnillo>} anillo
 * @property {HTMLElement} titular
 * @property {HTMLElement} cifra
 * @property {HTMLElement} valoracion
 * @property {HTMLElement} cifras
 * @property {HTMLElement} partes
 * @property {HTMLElement} lista
 * @property {HTMLElement} resumen
 * @property {HTMLDetailsElement} revision
 */

const CIEN = 100;
/** Desde qué parte de aciertos el nivel es alto o medio (por debajo, bajo; todas, pleno). */
const NIVELES = Object.freeze({ alto: 0.75, medio: 0.5 });
/** El anillo: su lienzo (42 × 42), su radio y su contorno medido en partes de cien. */
const ANILLO = Object.freeze({ lado: 42, radio: 15.9 });
const SVG = 'http://www.w3.org/2000/svg';
/** Lo que tarda la cifra del centro en contar hasta los aciertos, en milisegundos, y cuánto frena al final. */
const DURACION_DEL_CONTEO = 900;
const FRENADA = 3;
/** La salva de un pleno: cuántas piezas, hasta dónde llegan (en px) y sus colores (los de los datos). */
const CONFETI = Object.freeze({
  piezas: 18,
  distancia: 96,
  /** Cada pieza llega a una de estas partes de la distancia, por turnos, para que la salva no sea un círculo. */
  alcances: Object.freeze(Object.values({ corto: 0.7, medio: 0.85, largo: 1 })),
  colores: Object.freeze(['--dato-cataluna', '--dato-ue', '--dato-mujeres', '--color-acierto']),
});
const VUELTA = 360;
const CLAVES = Object.freeze({
  titulo: 'entender-ia.desafio.resultado.titulo',
  resultado: 'entender-ia.desafio.resultado',
  deTotal: 'entender-ia.desafio.de-total',
  aciertos: 'entender-ia.desafio.cifras.aciertos',
  fallos: 'entender-ia.desafio.cifras.fallos',
  porcentaje: 'entender-ia.desafio.cifras.porcentaje',
  partes: 'entender-ia.desafio.partes',
  repasar: 'entender-ia.desafio.repasar-parte',
  revision: 'entender-ia.desafio.revision',
  cuentaUna: 'entender-ia.desafio.cuenta.una',
  cuentaVarias: 'entender-ia.desafio.cuenta.varias',
  tuya: 'entender-ia.desafio.marca.tuya',
  correcta: 'entender-ia.desafio.marca.correcta',
  repetir: 'entender-ia.desafio.repetir',
});
/** El titular y la valoración de cada nivel. */
const TEXTOS_DEL_NIVEL = Object.freeze({
  pleno: { titular: 'entender-ia.desafio.titular.pleno', valoracion: 'entender-ia.desafio.todas' },
  alto: { titular: 'entender-ia.desafio.titular.alto', valoracion: 'entender-ia.desafio.bien' },
  medio: { titular: 'entender-ia.desafio.titular.medio', valoracion: 'entender-ia.desafio.repasar' },
  bajo: { titular: 'entender-ia.desafio.titular.bajo', valoracion: 'entender-ia.desafio.repasar' },
});

/** Si el sistema pide menos movimiento. */
const sinMovimiento = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** El nivel de un resultado. @param {number} aciertos @param {number} total @returns {keyof typeof TEXTOS_DEL_NIVEL} */
function nivelDe(aciertos, total) {
  if (aciertos === total) {
    return 'pleno';
  }
  if (aciertos >= total * NIVELES.alto) {
    return 'alto';
  }
  return aciertos >= total * NIVELES.medio ? 'medio' : 'bajo';
}

/** El anillo, vacío, con la cifra en el centro. */
function crearAnillo() {
  const { lado, radio } = ANILLO;
  const dibujo = document.createElementNS(SVG, 'svg');
  dibujo.setAttribute('viewBox', `0 0 ${lado} ${lado}`);
  const circulo = (/** @type {string} */ clase) => {
    const c = document.createElementNS(SVG, 'circle');
    for (const [nombre, valor] of Object.entries({
      class: clase,
      cx: lado / 2,
      cy: lado / 2,
      r: radio,
      pathLength: CIEN,
    })) {
      c.setAttribute(nombre, String(valor));
    }
    return c;
  };
  const parte = circulo('desafio-anillo-parte');
  dibujo.append(circulo('desafio-anillo-pista'), parte);
  const numero = crear('strong', { className: 'desafio-anillo-numero', textContent: '0' });
  const de = crear('span', { className: 'desafio-anillo-de' });
  const salva = crear('span', { className: 'desafio-confeti' });
  const figura = crear(
    'div',
    { className: 'desafio-anillo' },
    dibujo,
    crear('span', { className: 'desafio-anillo-centro' }, numero, de),
    salva,
  );
  figura.setAttribute('aria-hidden', 'true');
  return { figura, parte, numero, de, salva };
}

/** La cifra del centro cuenta de 0 hasta `hasta`, frenando al final. @param {HTMLElement} elemento @param {number} hasta */
function contar(elemento, hasta) {
  if (sinMovimiento()) {
    elemento.textContent = String(hasta);
    return;
  }
  const inicio = performance.now();
  const paso = (/** @type {number} */ ahora) => {
    const avance = Math.min(1, (ahora - inicio) / DURACION_DEL_CONTEO);
    elemento.textContent = String(Math.round(hasta * (1 - (1 - avance) ** FRENADA)));
    if (avance < 1) {
      requestAnimationFrame(paso);
    }
  };
  requestAnimationFrame(paso);
}

/** La salva de un pleno: piezas que salen del anillo en todas direcciones y se apagan. @param {HTMLElement} salva */
function lanzarConfeti(salva) {
  const { piezas, distancia, alcances, colores } = CONFETI;
  salva.replaceChildren(
    ...Array.from({ length: piezas }, (_, i) => {
      const angulo = (i / piezas) * 2 * Math.PI;
      const lejos = distancia * (alcances[i % alcances.length] ?? 1);
      const pieza = crear('span');
      pieza.style.setProperty('--dx', `${Math.cos(angulo) * lejos}px`);
      pieza.style.setProperty('--dy', `${Math.sin(angulo) * lejos}px`);
      pieza.style.setProperty('--giro', `${(i * VUELTA) / piezas}deg`);
      pieza.style.setProperty('--color', `var(${colores[i % colores.length]})`);
      return pieza;
    }),
  );
}

/** Una de las tres cifras: el número grande y, debajo, qué es. @param {string} numero @param {string} clave @param {string} clase */
function cifraDe(numero, clave, clase) {
  return crear(
    'li',
    { className: clase },
    crear('strong', { textContent: numero }),
    escribir(crear('span'), traducible(clave)),
  );
}

/**
 * Una fila por parte de la guía, en el orden de las preguntas: su nombre (enlace), un punto por pregunta, cuántas se
 * acertaron y «Repasar» si hubo fallos.
 * @param {Partida} partida @returns {HTMLElement[]}
 */
function filasPorParte({ preguntas, resultados }) {
  /** @type {Map<string, { texto: string, resultados: boolean[] }>} */
  const partes = new Map();
  preguntas.forEach(({ repaso, repasoTexto }, i) => {
    const parte = partes.get(repaso) ?? { texto: repasoTexto, resultados: [] };
    parte.resultados.push(resultados[i] ?? false);
    partes.set(repaso, parte);
  });
  return [...partes].map(([id, { texto, resultados: suyos }]) => {
    const aciertos = suyos.filter(Boolean).length;
    const puntos = crear(
      'span',
      { className: 'desafio-puntos' },
      ...suyos.map((bien) => crear('span', { className: bien ? 'es-acierto' : 'es-fallo' })),
    );
    puntos.setAttribute('aria-hidden', 'true');
    const final =
      aciertos < suyos.length
        ? escribir(crear('a', { className: 'desafio-repasar', href: `#${id}` }), traducible(CLAVES.repasar))
        : crear('span', { className: 'desafio-parte-bien', textContent: '✓' });
    return crear(
      'li',
      {},
      escribir(crear('a', { className: 'desafio-parte-nombre', href: `#${id}` }), traducible(texto)),
      puntos,
      escribir(
        crear('span', { className: 'desafio-parte-cuenta' }),
        traducible(CLAVES.resultado, { aciertos, total: suyos.length }),
      ),
      final,
    );
  });
}

/**
 * Las preguntas falladas: el enunciado, la respuesta elegida, la correcta y su porqué.
 * @param {Partida} partida @returns {HTMLElement[]}
 */
function falladas({ preguntas, resultados, elegidas }) {
  return preguntas.flatMap((pregunta, i) => {
    const elegida = elegidas[i];
    const correcta = pregunta.opciones.find((opcion) => opcion.correcta);
    if (resultados[i] || !elegida || !correcta) {
      return [];
    }
    const linea = (/** @type {string} */ rotulo, /** @type {string} */ clave, /** @type {string} */ clase) =>
      crear(
        'p',
        { className: clase },
        crear('strong', {}, escribir(crear('span'), traducible(rotulo)), ':'),
        ' ',
        escribir(crear('span'), traducible(clave)),
      );
    return [
      crear(
        'li',
        {},
        escribir(crear('p', { className: 'desafio-revision-enunciado' }), traducible(pregunta.enunciado)),
        linea(CLAVES.tuya, elegida.clave, 'es-tuya'),
        linea(CLAVES.correcta, correcta.clave, 'es-buena'),
        escribir(crear('p', { className: 'desafio-revision-porque' }), traducible(correcta.porque)),
      ),
    ];
  });
}

/**
 * La pantalla del resultado, vacía y oculta, y la función que la pinta con una partida terminada.
 * @returns {{ elemento: HTMLElement, repetir: HTMLButtonElement, pintar: (partida: Partida) => void }}
 */
export function crearResultado() {
  const anillo = crearAnillo();
  const titulo = escribir(crear('h3', { className: 'desafio-resultado-titulo' }), traducible(CLAVES.titulo));
  const titular = crear('p', { className: 'desafio-titular' });
  const cifra = crear('p', { className: 'solo-lectores' });
  const valoracion = crear('p', { className: 'desafio-valoracion' });
  const cifras = crear('ul', { className: 'desafio-cifras' });
  const partesTitulo = escribir(crear('p', { className: 'desafio-partes-titulo' }), traducible(CLAVES.partes));
  const partes = crear('ul', { className: 'desafio-partes' });
  const resumen = crear('summary');
  const lista = crear('ol');
  const revision = crear('details', { className: 'desafio-revision' }, resumen, lista);
  const repetir = escribir(crear('button', { type: 'button', className: 'boton-accion' }), traducible(CLAVES.repetir));
  const cabeza = crear(
    'div',
    { className: 'desafio-resultado-cabeza' },
    anillo.figura,
    crear('div', { className: 'desafio-resultado-texto' }, titulo, titular, cifra, valoracion, cifras),
  );
  const elemento = crear(
    'div',
    { className: 'desafio-resultado', hidden: true, tabIndex: -1 },
    cabeza,
    partesTitulo,
    partes,
    revision,
    repetir,
  );

  const piezas = { elemento, anillo, titular, cifra, valoracion, cifras, partes, lista, resumen, revision };
  return { elemento, repetir, pintar: (/** @type {Partida} */ partida) => pintarResultado(piezas, partida) };
}

/**
 * Pinta el resultado de una partida terminada: textos, cifras, partes y revisión; después, el anillo se llena, la cifra
 * cuenta y, con un pleno, sale el confeti.
 * @param {PiezasDelResultado} piezas @param {Partida} partida
 */
function pintarResultado(piezas, partida) {
  const { elemento, anillo, titular, cifra, valoracion, cifras, partes, lista, resumen, revision } = piezas;
  const total = partida.preguntas.length;
  const aciertos = partida.resultados.filter(Boolean).length;
  const fallos = total - aciertos;
  const nivel = nivelDe(aciertos, total);
  elemento.classList.toggle('es-pleno', nivel === 'pleno');
  escribir(titular, traducible(TEXTOS_DEL_NIVEL[nivel].titular));
  escribir(valoracion, traducible(TEXTOS_DEL_NIVEL[nivel].valoracion));
  escribir(cifra, traducible(CLAVES.resultado, { aciertos, total }));
  escribir(anillo.de, traducible(CLAVES.deTotal, { total }));
  cifras.replaceChildren(
    cifraDe(String(aciertos), CLAVES.aciertos, 'es-acierto'),
    cifraDe(String(fallos), CLAVES.fallos, 'es-fallo'),
    cifraDe(`${Math.round((aciertos / total) * CIEN)} %`, CLAVES.porcentaje, 'es-porcentaje'),
  );
  partes.replaceChildren(...filasPorParte(partida));
  const filas = falladas(partida);
  lista.replaceChildren(...filas);
  resumen.replaceChildren(
    escribir(crear('span'), traducible(CLAVES.revision)),
    ' ',
    escribir(crear('span'), traducible(fallos === 1 ? CLAVES.cuentaUna : CLAVES.cuentaVarias, { n: fallos })),
  );
  revision.open = false;
  revision.hidden = filas.length === 0;
  const parte = (aciertos / total) * CIEN;
  anillo.parte.setAttribute('stroke-dasharray', `0 ${CIEN}`);
  anillo.numero.textContent = '0';
  anillo.salva.replaceChildren();
  requestAnimationFrame(() => {
    requestAnimationFrame(() => anillo.parte.setAttribute('stroke-dasharray', `${parte} ${CIEN - parte}`));
    contar(anillo.numero, aciertos);
    if (nivel === 'pleno' && !sinMovimiento()) {
      lanzarConfeti(anillo.salva);
    }
  });
}
