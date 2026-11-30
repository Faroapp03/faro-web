// Los niveles de exposición a la IA de las diapositivas de «Datos globales» (graficos-diapositiva.js tiene los demás
// gráficos): una fila por gran grupo, del nivel 1 (claro) al 5 (oscuro), y un cartel con las ocupaciones de cada tramo.
import { crear } from '../dom.js';
import { escribirAtributo } from '../idioma.js';
import { conTexto } from './ficha.js';
import { lienzo, parte } from './graficos-diapositiva.js';

/**
 * @import { Parte } from '../textos.js'
 * @typedef {{exposicion: (nivel: number) => Parte, cuenta: (cuantas: number, total: number) => Parte,
 * boton: (grupo: Parte, nivel: number, cuantas: number, total: number) => Parte, cerrar: Parte}} RotulosDelCartel
 * @typedef {{etiqueta: Parte, niveles: number[], ocupaciones: {nivel: number, nombre: Parte}[]}} FilaDeNiveles
 * @typedef {{etiqueta: Parte, nivel: number, n: number, total: number, nombres: {nivel: number, nombre: Parte}[]}}
 * TramoDeNiveles
 * @typedef {{caja: HTMLElement, cartel: HTMLElement, abierto: HTMLButtonElement | null, fijo: boolean,
 * devolviendoFoco: boolean}} EstadoDelCartel
 */

/** A partir de cuántas ocupaciones el cartel las pone en dos columnas (si cabe). */
const LISTA_LARGA = 8;
/** Los niveles de exposición, del 1 (claro) al 5 (oscuro): una muestra de cada uno en la clave de la escala. */
export const NIVELES_DE_EXPOSICION = 5;
/** Los píxeles que separan el cartel de la fila del tramo que lo abre. */
const SEPARACION_DEL_CARTEL = 6;

/** Cuántos carteles de ocupaciones hay en la página: cada uno lleva su propio id. */
let carteles = 0;

/** La nota y la clave de la escala, de menos a más expuesto. @param {Parte} menos @param {Parte} mas @param {Parte} nota */
function escalaDeNiveles(menos, mas, nota) {
  return crear(
    'div',
    { className: 'dg-g-niveles-escala' },
    conTexto('p', { className: 'dg-g-niveles-nota' }, nota),
    crear(
      'p',
      { className: 'dg-g-niveles-clave' },
      conTexto('span', {}, menos),
      crear(
        'span',
        { className: 'dg-g-niveles-muestra' },
        ...Array.from({ length: NIVELES_DE_EXPOSICION }, (_, i) => crear('i', { className: `dg-g-nivel-${i + 1}` })),
      ),
      conTexto('span', {}, mas),
    ),
  );
}

/**
 * El cartel de un gráfico, oculto y con su propio id, y lo que se sabe de él: el tramo que lo abrió, si está fijo
 * (pulsado) y si la «×» está devolviendo el foco al tramo, porque ese foco no vuelve a abrirlo.
 * @param {HTMLElement} caja @returns {EstadoDelCartel}
 */
function cartelDe(caja) {
  carteles += 1;
  const cartel = crear('div', { className: 'dg-g-cartel', id: `dg-g-cartel-${carteles}` });
  cartel.hidden = true;
  return { caja, cartel, abierto: null, fijo: false, devolviendoFoco: false };
}

/** Cierra el cartel. @param {EstadoDelCartel} estado */
function cerrar(estado) {
  estado.abierto?.setAttribute('aria-expanded', 'false');
  estado.abierto = null;
  estado.fijo = false;
  estado.cartel.hidden = true;
}

/**
 * Abre el cartel con lo de un tramo, debajo de la fila del tramo, centrado en él sin salirse del gráfico.
 * @param {EstadoDelCartel} estado @param {HTMLButtonElement} boton @param {() => HTMLElement[]} contenido
 */
function abrir(estado, boton, contenido) {
  const { caja, cartel } = estado;
  if (estado.abierto !== boton) {
    estado.abierto?.setAttribute('aria-expanded', 'false');
    estado.abierto = boton;
    boton.setAttribute('aria-expanded', 'true');
    cartel.replaceChildren(...contenido());
  }
  cartel.hidden = false;
  const marco = caja.getBoundingClientRect();
  const tramo = boton.getBoundingClientRect();
  const fila = boton.closest('.dg-g-fila')?.getBoundingClientRect() ?? tramo;
  const ancho = cartel.offsetWidth;
  const izquierda = tramo.left + tramo.width / 2 - marco.left - ancho / 2;
  cartel.style.left = `${Math.max(0, Math.min(marco.width - ancho, izquierda))}px`;
  cartel.style.top = `${fila.bottom - marco.top + SEPARACION_DEL_CARTEL}px`;
}

/**
 * La «×» del cartel: lo cierra y devuelve el foco al tramo que lo abrió.
 * @param {EstadoDelCartel} estado @param {HTMLButtonElement} boton @param {Parte} rotulo
 */
function equisDelCartel(estado, boton, rotulo) {
  const equis = crear('button', { type: 'button', className: 'dg-g-cartel-cerrar', textContent: '×' });
  escribirAtributo(equis, 'aria-label', rotulo);
  equis.addEventListener('click', () => {
    cerrar(estado);
    estado.devolviendoFoco = true;
    boton.focus({ preventScroll: true });
    estado.devolviendoFoco = false;
  });
  return equis;
}

/**
 * Lo que enseña el cartel de un tramo: su grupo, su exposición, cuántas ocupaciones son y cuáles.
 * @param {EstadoDelCartel} estado @param {HTMLButtonElement} boton @param {TramoDeNiveles} tramo
 * @param {RotulosDelCartel} rotulos @returns {HTMLElement[]}
 */
function contenidoDelCartel(estado, boton, { etiqueta, nivel, n, total, nombres }, rotulos) {
  return [
    crear(
      'div',
      { className: 'dg-g-cartel-cabeza' },
      conTexto('p', { className: 'dg-g-cartel-grupo' }, etiqueta),
      equisDelCartel(estado, boton, rotulos.cerrar),
    ),
    crear(
      'p',
      { className: 'dg-g-cartel-nivel' },
      crear('i', { className: `dg-g-nivel-${nivel}` }),
      conTexto('span', {}, rotulos.exposicion(nivel)),
    ),
    conTexto('p', { className: 'dg-g-cartel-cuenta' }, rotulos.cuenta(n, total)),
    crear(
      'ul',
      { className: `dg-g-cartel-lista${nombres.length > LISTA_LARGA ? ' dg-g-cartel-lista--larga' : ''}` },
      ...nombres.map((o) => conTexto('li', {}, o.nombre)),
    ),
  ];
}

/**
 * Un tramo de la barra, un botón: al pasar el ratón o al llegar con el teclado abre el cartel; al pulsarlo, lo deja
 * fijo, y al volver a pulsarlo, lo cierra.
 * @param {EstadoDelCartel} estado @param {TramoDeNiveles} tramo @param {RotulosDelCartel} rotulos
 */
function botonDelTramo(estado, tramo, rotulos) {
  const { etiqueta, nivel, n, total } = tramo;
  const boton = crear('button', { type: 'button', className: `dg-g-tramo dg-g-nivel-${nivel}` });
  boton.style.setProperty('--ancho', parte(n, total));
  boton.setAttribute('aria-expanded', 'false');
  boton.setAttribute('aria-controls', estado.cartel.id);
  escribirAtributo(boton, 'aria-label', rotulos.boton(etiqueta, nivel, n, total));
  const contenido = () => contenidoDelCartel(estado, boton, tramo, rotulos);
  boton.addEventListener('pointerenter', (evento) => {
    if (evento.pointerType === 'mouse' && !estado.fijo) {
      abrir(estado, boton, contenido);
    }
  });
  boton.addEventListener('focus', () => {
    if (!estado.fijo && !estado.devolviendoFoco) {
      abrir(estado, boton, contenido);
    }
  });
  boton.addEventListener('click', () => {
    if (estado.abierto === boton && estado.fijo) {
      cerrar(estado);
      return;
    }
    abrir(estado, boton, contenido);
    estado.fijo = true;
  });
  return boton;
}

/**
 * La fila de un gran grupo: su nombre y una barra con un tramo por nivel que tenga ocupaciones. Salir de la barra con
 * el ratón cierra el cartel, si no se ha pulsado.
 * @param {EstadoDelCartel} estado @param {FilaDeNiveles} fila @param {RotulosDelCartel} rotulos
 */
function filaDeNiveles(estado, { etiqueta, niveles: cuenta, ocupaciones }, rotulos) {
  const total = cuenta.reduce((suma, n) => suma + n, 0) || 1;
  const barra = crear('span', { className: 'dg-g-niveles-barra' });
  cuenta.forEach((n, i) => {
    if (n <= 0) {
      return;
    }
    const nivel = i + 1;
    const nombres = ocupaciones.filter((o) => o.nivel === nivel);
    barra.append(botonDelTramo(estado, { etiqueta, nivel, n, total, nombres }, rotulos));
  });
  barra.addEventListener('pointerleave', (evento) => {
    if (evento.pointerType === 'mouse' && !estado.fijo) {
      cerrar(estado);
    }
  });
  return crear('div', { className: 'dg-g-fila' }, conTexto('span', { className: 'dg-g-etiqueta' }, etiqueta), barra);
}

/** Lo que cierra el cartel desde fuera de los tramos: Escape, el foco que sale del gráfico o tocar fuera. @param {EstadoDelCartel} estado */
function cerrarDesdeFuera(estado) {
  const { caja } = estado;
  caja.addEventListener('keydown', (evento) => {
    if (evento.key === 'Escape' && estado.abierto) {
      const boton = estado.abierto;
      cerrar(estado);
      boton.focus();
    }
  });
  caja.addEventListener('focusout', (evento) => {
    if (!(evento.relatedTarget instanceof Node && caja.contains(evento.relatedTarget))) {
      cerrar(estado);
    }
  });
  document.addEventListener('pointerdown', (evento) => {
    if (estado.abierto && !(evento.target instanceof Node && caja.contains(evento.target))) {
      cerrar(estado);
    }
  });
}

/**
 * Cuántas ocupaciones de cada gran grupo hay en cada nivel de exposición: una fila por gran grupo, del nivel 1 (claro)
 * al 5 (oscuro), con una nota y la escala encima. Cada tramo es un botón: al pasar el ratón, al llegar con el teclado
 * o al tocarlo en el móvil abre un cartel con su grupo, su exposición y sus ocupaciones. Lo cierran salir con el
 * ratón (si no se ha pulsado), volver a pulsarlo, tocar fuera o Escape.
 * @param {FilaDeNiveles[]} filas
 * @param {{menos: Parte, mas: Parte, nota: Parte, nombre?: Parte, cartel: RotulosDelCartel}} rotulos
 */
export function niveles(filas, { menos, mas, nota, nombre, cartel: rotulos }) {
  const caja = lienzo('dg-g-niveles', nombre);
  const estado = cartelDe(caja);
  caja.append(escalaDeNiveles(menos, mas, nota));
  for (const fila of filas) {
    caja.append(filaDeNiveles(estado, fila, rotulos));
  }
  cerrarDesdeFuera(estado);
  caja.append(estado.cartel);
  return caja;
}
