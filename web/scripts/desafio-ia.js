// El desafío «¿Cuánto sabes de IA?» de la guía «Qué es la IA»: doce situaciones, una cada vez. Al tocar una respuesta
// se ve si es correcta (en verde, con ✓) o no (en rojo, con ✗, y la correcta en verde) y por qué, en una región que
// leen los lectores de pantalla; las opciones quedan bloqueadas hasta «Siguiente pregunta». Al final, la pantalla del
// resultado (desafio-resultado.js): el anillo, el titular, las cifras, cada parte de la guía con sus aciertos y la
// revisión de las preguntas falladas. Se puede repetir: en cada partida las opciones de cada pregunta salen en un orden
// nuevo (las letras A, B y C son de su posición, no de la opción), así que no vale recordar la letra. Cuenta la primera
// respuesta de cada
// pregunta, no tiene cronómetro y no guarda nada: ni almacenamiento, ni cookies, ni red. Todo vive en memoria mientras
// la página está abierta.
//
// El HTML trae el desafío como una lista que se lee sin JavaScript ([data-desafio-lista]): cada situación
// ([data-pregunta], con la parte que repasar en data-repaso y su nombre en data-repaso-texto) tiene su enunciado
// ([data-enunciado]), sus opciones ([data-opcion="a"], la buena con data-correcta) y, dentro de un <details>, el porqué
// de cada una ([data-porque="a"]). Todos llevan su clave en data-texto. El módulo lee esas claves, oculta la lista y
// arma el juego en [data-desafio-juego], con un fieldset por pregunta y botones; todo se escribe con su clave, así que
// cambia de idioma con la página. Si la lista no cumple ese contrato, lanza PaginaIncompleta y la lista se queda.
//
// Encima de cada pregunta van una barra de tantos tramos como preguntas (verde si se acertó, roja si no, azul claro la
// de la pregunta en curso) y el marcador de aciertos y fallos; las dos cosas son adorno (aria-hidden): lo dicen ya el
// progreso y la explicación. Con el foco dentro del juego, A, B y C (o 1, 2 y 3) responden; al responder, el foco va a
// «Siguiente», que se pulsa con Intro.

import './sitio.js';
import { crearResultado } from './desafio-resultado.js';
import { crear, PaginaIncompleta } from './dom.js';
import { escribir } from './idioma.js';
import { traducible } from './textos.js';

/** Una pregunta necesita al menos dos opciones. */
const MINIMO_DE_OPCIONES = 2;
/** Las teclas que eligen la primera, la segunda y la tercera opción. */
const TECLAS = Object.freeze({ a: 0, b: 1, c: 2, 1: 0, 2: 1, 3: 2 });
/** Claves de los textos que escribe el guion. */
const CLAVES = Object.freeze({
  progreso: 'entender-ia.desafio.progreso',
  siguiente: 'entender-ia.desafio.siguiente',
  verResultado: 'entender-ia.desafio.ver-resultado',
  correcto: 'entender-ia.desafio.correcto',
  incorrecto: 'entender-ia.desafio.incorrecto',
  marcaCorrecta: 'entender-ia.desafio.marca.correcta',
  marcaIncorrecta: 'entender-ia.desafio.marca.incorrecta',
  marcaTuya: 'entender-ia.desafio.marca.tuya',
});

/**
 * Una opción de una pregunta, con las claves de su texto y de su porqué.
 * @typedef {{ letra: string, clave: string, porque: string, correcta: boolean }} Opcion
 */
/**
 * Una pregunta leída del HTML.
 * @typedef {{ enunciado: string, opciones: Opcion[], repaso: string, repasoTexto: string }} Pregunta
 */
/**
 * Las piezas del juego, creadas una vez.
 * @typedef {Object} Piezas
 * @property {HTMLElement} cabecera
 * @property {HTMLElement} progreso
 * @property {HTMLElement} marcador
 * @property {HTMLElement} tramos
 * @property {HTMLFieldSetElement} pregunta
 * @property {HTMLElement} enunciado
 * @property {HTMLElement} opciones
 * @property {HTMLElement} explicacion
 * @property {HTMLButtonElement} siguiente
 * @property {HTMLElement} resultado
 * @property {HTMLButtonElement} repetir
 * @property {(partida: Partida) => void} pintarResultado
 */
/**
 * La partida en curso: solo en memoria.
 * @typedef {Object} Partida
 * @property {Pregunta[]} preguntas
 * @property {Piezas} piezas
 * @property {number} actual
 * @property {number} aciertos
 * @property {Pregunta[]} falladas
 * @property {boolean[]} resultados
 * @property {Opcion[]} elegidas
 * @property {boolean} respondida
 */

/**
 * La clave de data-texto de un elemento, o PaginaIncompleta si falta.
 * @param {Element | null} elemento @param {string} que @returns {string}
 */
function claveDe(elemento, que) {
  const clave = elemento instanceof HTMLElement ? elemento.dataset.texto : undefined;
  if (!clave) {
    throw new PaginaIncompleta(`Al desafío le falta la clave de ${que}`);
  }
  return clave;
}

/**
 * Lee una situación de la lista del HTML y comprueba que tiene enunciado, opciones con su porqué y una sola correcta.
 * @param {HTMLElement} elemento @param {number} posicion @returns {Pregunta}
 */
export function leerPregunta(elemento, posicion) {
  const numero = posicion + 1;
  const opciones = [...elemento.querySelectorAll('[data-opcion]')].map((opcion) => {
    const letra = opcion instanceof HTMLElement ? (opcion.dataset.opcion ?? '') : '';
    return {
      letra,
      clave: claveDe(opcion, `la opción ${letra} de la pregunta ${numero}`),
      porque: claveDe(
        elemento.querySelector(`[data-porque="${letra}"]`),
        `el porqué ${letra} de la pregunta ${numero}`,
      ),
      correcta: opcion.hasAttribute('data-correcta'),
    };
  });
  const { repaso = '', repasoTexto = '' } = elemento.dataset;
  if (opciones.length < MINIMO_DE_OPCIONES || opciones.filter(({ correcta }) => correcta).length !== 1) {
    throw new PaginaIncompleta(`La pregunta ${numero} del desafío no tiene opciones o una sola correcta`);
  }
  if (!repaso || !repasoTexto) {
    throw new PaginaIncompleta(`La pregunta ${numero} del desafío no dice qué parte repasar`);
  }
  return {
    enunciado: claveDe(elemento.querySelector('[data-enunciado]'), `la pregunta ${numero}`),
    opciones,
    repaso,
    repasoTexto,
  };
}

/**
 * Las piezas del juego, vacías, ya dentro de su contenedor.
 * @param {HTMLElement} juego @returns {Piezas}
 */
function crearPiezas(juego) {
  const enunciado = crear('h3', { className: 'desafio-enunciado', tabIndex: -1 });
  const opciones = crear('div', { className: 'desafio-opciones' });
  const pregunta = crear('fieldset', { className: 'desafio-pregunta' }, crear('legend', {}, enunciado), opciones);
  const explicacion = crear('div', { className: 'desafio-explicacion' });
  explicacion.setAttribute('aria-live', 'polite');
  const siguiente = crear('button', { type: 'button', className: 'boton-accion', hidden: true });
  const { elemento: resultado, repetir, pintar: pintarResultado } = crearResultado();
  const progreso = crear('p', { className: 'desafio-progreso' });
  const marcador = crear('p', { className: 'desafio-marcador' });
  const cabecera = crear('div', { className: 'desafio-cabecera' }, progreso, marcador);
  const tramos = crear('div', { className: 'desafio-tramos' });
  for (const adorno of [marcador, tramos]) {
    adorno.setAttribute('aria-hidden', 'true');
  }
  juego.replaceChildren(cabecera, tramos, pregunta, explicacion, siguiente, resultado);
  return {
    cabecera,
    progreso,
    marcador,
    tramos,
    pregunta,
    enunciado,
    opciones,
    explicacion,
    siguiente,
    resultado,
    repetir,
    pintarResultado,
  };
}

/**
 * La barra de tramos y el marcador: un tramo por pregunta (acertada, fallada, en curso o por hacer) y «✓ 3 ✗ 1».
 * @param {Partida} partida
 */
function pintarTramos(partida) {
  const { piezas, preguntas, resultados, actual } = partida;
  const estado = (/** @type {number} */ i) => {
    if (i < resultados.length) {
      return resultados[i] ? 'es-acierto' : 'es-fallo';
    }
    return i === actual ? 'es-actual' : '';
  };
  piezas.tramos.replaceChildren(...preguntas.map((_, i) => crear('span', { className: estado(i) })));
  piezas.marcador.replaceChildren(
    crear('span', { className: 'es-acierto', textContent: `✓ ${partida.aciertos}` }),
    crear('span', { className: 'es-fallo', textContent: `✗ ${partida.falladas.length}` }),
  );
}

/**
 * Lleva el foco a un elemento sin que la vista salte; solo si se ha quedado fuera de la pantalla, la vista va hasta él,
 * lo justo para verlo.
 * @param {HTMLElement} elemento
 */
function enfocar(elemento) {
  elemento.focus({ preventScroll: true });
  if (typeof elemento.getBoundingClientRect !== 'function') {
    return;
  }
  const { top, bottom } = elemento.getBoundingClientRect();
  if (top < 0 || bottom > window.innerHeight) {
    elemento.scrollIntoView({ block: 'nearest' });
  }
}

/** Las letras que se ven, por posición. */
const LETRAS = 'abc';

/**
 * Una copia de las opciones en un orden al azar (Fisher-Yates).
 * @param {Opcion[]} opciones @returns {Opcion[]}
 */
function barajar(opciones) {
  const copia = [...opciones];
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const esta = /** @type {Opcion} */ (copia[i]);
    copia[i] = /** @type {Opcion} */ (copia[j]);
    copia[j] = esta;
  }
  return copia;
}

/**
 * Una opción como botón, con su texto y la letra de su posición; la marca ✓ o ✗ se le añade al responder.
 * @param {Partida} partida @param {Opcion} opcion @param {number} posicion @returns {HTMLButtonElement}
 */
function crearBoton(partida, opcion, posicion) {
  const boton = crear('button', { type: 'button', className: 'desafio-opcion' });
  boton.dataset.opcion = opcion.letra;
  boton.dataset.letra = LETRAS.charAt(posicion);
  boton.append(escribir(crear('span', { className: 'desafio-opcion-texto' }), traducible(opcion.clave)));
  boton.addEventListener('click', () => responder(partida, opcion));
  return boton;
}

/**
 * Pinta la pregunta en curso: su número, su enunciado y sus opciones, sin responder.
 * @param {Partida} partida
 */
function pintarPregunta(partida) {
  const { piezas, preguntas, actual } = partida;
  const pregunta = preguntas[actual];
  if (!pregunta) {
    return;
  }
  escribir(piezas.progreso, traducible(CLAVES.progreso, { numero: actual + 1, total: preguntas.length }));
  escribir(piezas.enunciado, traducible(pregunta.enunciado));
  piezas.opciones.replaceChildren(
    ...barajar(pregunta.opciones).map((opcion, posicion) => crearBoton(partida, opcion, posicion)),
  );
  piezas.explicacion.replaceChildren();
  piezas.siguiente.hidden = true;
  partida.respondida = false;
  pintarTramos(partida);
}

/**
 * Añade a un botón ya respondido su marca: el icono, que se ve, y la palabra, para los lectores de pantalla.
 * @param {HTMLElement} boton @param {boolean} correcta @param {boolean} elegida
 */
function marcar(boton, correcta, elegida) {
  boton.classList.add(correcta ? 'es-correcta' : 'es-incorrecta');
  const icono = crear('span', { className: 'desafio-marca', textContent: correcta ? '✓' : '✗' });
  icono.setAttribute('aria-hidden', 'true');
  const palabra = escribir(
    crear('span', { className: 'solo-lectores' }),
    traducible(correcta ? CLAVES.marcaCorrecta : CLAVES.marcaIncorrecta),
  );
  boton.append(icono, palabra);
  if (elegida) {
    boton.append(escribir(crear('span', { className: 'solo-lectores' }), traducible(CLAVES.marcaTuya)));
  }
}

/**
 * Responde la pregunta en curso con una opción, si aún no estaba respondida: marca la elegida y la correcta, bloquea
 * las opciones, explica la respuesta y deja ver el botón para seguir.
 * @param {Partida} partida @param {Opcion} elegida
 */
function responder(partida, elegida) {
  const pregunta = partida.preguntas[partida.actual];
  if (partida.respondida || !pregunta) {
    return;
  }
  partida.respondida = true;
  partida.resultados.push(elegida.correcta);
  partida.elegidas.push(elegida);
  if (elegida.correcta) {
    partida.aciertos += 1;
  } else {
    partida.falladas.push(pregunta);
  }
  const { piezas } = partida;
  for (const boton of piezas.opciones.querySelectorAll('button')) {
    const opcion = pregunta.opciones.find(({ letra }) => letra === boton.dataset.opcion);
    boton.setAttribute('aria-disabled', 'true');
    if (opcion && (opcion.correcta || opcion === elegida)) {
      marcar(boton, opcion.correcta, opcion === elegida);
    }
  }
  const veredicto = escribir(crear('strong'), traducible(elegida.correcta ? CLAVES.correcto : CLAVES.incorrecto));
  const porque = escribir(crear('span'), traducible(elegida.porque));
  const clase = elegida.correcta ? 'es-correcta' : 'es-incorrecta';
  piezas.explicacion.replaceChildren(crear('p', { className: clase }, veredicto, ' ', porque));
  const esLaUltima = partida.actual === partida.preguntas.length - 1;
  escribir(piezas.siguiente, traducible(esLaUltima ? CLAVES.verResultado : CLAVES.siguiente));
  piezas.siguiente.hidden = false;
  pintarTramos(partida);
  enfocar(piezas.siguiente);
}

/**
 * Enseña el resultado en lugar de la pregunta y le lleva el foco.
 * @param {Partida} partida
 */
function mostrarResultado(partida) {
  const { piezas } = partida;
  for (const pieza of [piezas.cabecera, piezas.tramos, piezas.pregunta, piezas.explicacion, piezas.siguiente]) {
    pieza.hidden = true;
  }
  piezas.resultado.hidden = false;
  piezas.pintarResultado(partida);
  enfocar(piezas.resultado);
}

/**
 * Vuelve a la primera pregunta, sin aciertos ni fallos, y le lleva el foco.
 * @param {Partida} partida
 */
function empezar(partida) {
  Object.assign(partida, { actual: 0, aciertos: 0, falladas: [], resultados: [], elegidas: [], respondida: false });
  const { piezas } = partida;
  piezas.resultado.hidden = true;
  for (const pieza of [piezas.cabecera, piezas.tramos, piezas.pregunta, piezas.explicacion]) {
    pieza.hidden = false;
  }
  pintarPregunta(partida);
}

/**
 * «Siguiente pregunta» o, en la última, «Ver el resultado».
 * @param {Partida} partida
 */
function seguir(partida) {
  if (!partida.respondida) {
    return;
  }
  if (partida.actual === partida.preguntas.length - 1) {
    mostrarResultado(partida);
    return;
  }
  partida.actual += 1;
  pintarPregunta(partida);
  enfocar(partida.piezas.enunciado);
}

/**
 * Pone en marcha el desafío de la página, si lo tiene: lee la lista, arma el juego y lo enseña en su lugar.
 * @throws {PaginaIncompleta} Si falta el contenedor del juego o una pregunta no cumple el contrato; la lista se queda.
 */
function iniciarDesafio() {
  const lista = document.querySelector('[data-desafio-lista]');
  if (!(lista instanceof HTMLElement)) {
    return;
  }
  const juego = document.querySelector('[data-desafio-juego]');
  if (!(juego instanceof HTMLElement)) {
    throw new PaginaIncompleta('Al desafío le falta su contenedor [data-desafio-juego]');
  }
  const preguntas = [...lista.querySelectorAll('[data-pregunta]')].map((elemento, posicion) => {
    if (!(elemento instanceof HTMLElement)) {
      throw new PaginaIncompleta('Una pregunta del desafío no es un elemento HTML');
    }
    return leerPregunta(elemento, posicion);
  });
  if (!preguntas.length) {
    throw new PaginaIncompleta('El desafío no tiene preguntas');
  }
  /** @type {Partida} */
  const partida = {
    preguntas,
    piezas: crearPiezas(juego),
    actual: 0,
    aciertos: 0,
    falladas: [],
    resultados: [],
    elegidas: [],
    respondida: false,
  };
  partida.piezas.siguiente.addEventListener('click', () => seguir(partida));
  juego.addEventListener('keydown', (evento) => {
    const indice = /** @type {Record<string, number>} */ (TECLAS)[evento.key.toLowerCase()];
    if (partida.respondida || indice === undefined || evento.altKey || evento.ctrlKey || evento.metaKey) {
      return;
    }
    const boton = partida.piezas.opciones.querySelectorAll('button')[indice];
    if (boton instanceof HTMLButtonElement) {
      evento.preventDefault();
      boton.click();
    }
  });
  partida.piezas.repetir.addEventListener('click', () => {
    empezar(partida);
    enfocar(partida.piezas.enunciado);
  });
  empezar(partida);
  lista.hidden = true;
  juego.hidden = false;
}

iniciarDesafio();
