// El trabajo en Cataluña dentro de «Datos globales»: cuánta gente trabaja y en qué, y cuánto se contrata. Las cifras
// llegan resumidas en la propia página (herramientas/web/resumen-trabajo-region.ts las saca del paquete de datos en
// cada construcción), así que cambian con cada edición de los datos sin tocar este archivo. Los titulares y las
// lecturas se deciden con las cifras: ninguno nombra un grupo que los datos no sostengan.
import { crear } from '../dom.js';
import { traducible } from '../textos.js';
import { numeroDelCapitulo } from './capitulos.js';
import { numeroEscrito, porcentajeEscrito } from './cifras.js';
import { filaDeComparacion } from './clasificacion.js';
import { conTexto } from './ficha.js';
import { capitulo } from './seccion.js';

/**
 * @import { Parte } from '../textos.js'
 * @typedef {{codigo: string, personas: number, variacion: number}} GrupoDeEmpleo
 * @typedef {{periodo: string, personas: number, variacion: number, grupos: GrupoDeEmpleo[]}} Empleo
 * @typedef {{periodo: string, contratos: number, personas: number, variacion: number, porPersona: number,
 * indefinidos: number, parcial: number, diasTemporales: number, demandantes: number,
 * ocupacionesConContratos: number}} Contratacion
 * @typedef {{anio: number, total: number, grupos: {codigo: string, mujeres: number}[]}} Mujeres
 * @typedef {{anio: number, mujeres: number, hombres: number, brechaMenor: number, brechaMayor: number,
 * grupos: number, porGrupo: {codigo: string, brecha: number}[]}} Salarios
 * @typedef {{anio: number, media: number, niveles: {id: string, euros: number}[], edades: {id: string, euros: number}[],
 * grupos: {codigo: string, euros: number}[]}} Estudios
 * @typedef {{obligatoria: number, bachillerato: number, fp: number, universitarios: number}} EstudiosOcupados
 * @typedef {{codigo: string, nivel: number, es: string, ca: string}} OcupacionExpuesta
 * @typedef {{mujeres: number, hombres: number, grupos: {codigo: string, grupos: number, altos: number,
 * niveles: number[], ocupaciones: OcupacionExpuesta[]}[]}} Exposicion
 * @typedef {{anio: number, basicos: number, medios: number, superiores: number}} Paro
 * @typedef {{anios: number[], tasas: number[]}} TasaDeEmpleo
 * @typedef {{anios: number[], empleo: number[], paro: number[]}} Personas
 * @typedef {{empleo: Empleo, contratacion: Contratacion, mujeres: Mujeres, salarios: Salarios, estudios: Estudios,
 * exposicion: Exposicion, paro: Paro, tasaDeEmpleo: TasaDeEmpleo, personas: Personas,
 * estudiosOcupados: EstudiosOcupados}} ResumenTrabajo
 */

const MILLON = 1_000_000;
const CIEN = 100;

/** @returns {ResumenTrabajo | null} El resumen que la construcción dejó en la página, o null si no lo hay. */
export function leerResumenTrabajo() {
  const plantilla = /** @type {HTMLTemplateElement | null} */ (
    document.querySelector('template[data-resumen-trabajo]')
  );
  const texto = plantilla?.content?.textContent?.trim();
  return texto ? JSON.parse(texto) : null;
}

/** Un entero con punto de millar, como se escribe en castellano y en catalán: «3.944.500». @param {number} valor */
export function miles(valor) {
  return String(Math.round(valor)).replace(/\B(?=(\d{3})+$)/g, '.');
}

/** Una cantidad en millones, con dos decimales: «3,94». @param {number} valor */
export function millones(valor) {
  return numeroEscrito(valor / MILLON, 2);
}

/** Una variación con su signo: «+6,7 %», «−6,6 %». @param {number} variacion */
export function variacionEscrita(variacion) {
  const cifra = porcentajeEscrito(Math.abs(variacion));
  if (variacion > 0) {
    return `+${cifra}`;
  }
  return variacion < 0 ? `−${cifra}` : cifra;
}

/** El nombre breve de un gran grupo de ocupación. @param {string} codigo */
export function nombreDelGrupo(codigo) {
  return traducible(`datos-globales.grupo.${codigo}`);
}

/**
 * Una figura de barras horizontales con su título, lo que mide y su fuente.
 * @param {{id: string, titulo: Parte, sub: Parte, filas: HTMLElement[], pie: Parte}} partes
 */
export function figuraDeBarras({ id, titulo, sub, filas, pie }) {
  const figura = crear(
    'figure',
    { className: 'dg-figura dg-desglose' },
    conTexto('h3', { id, className: 'dg-figura-titulo' }, titulo),
    conTexto('p', { className: 'dg-figura-sub' }, sub),
    crear('ul', { className: 'dg-comparacion-barras' }, ...filas),
    conTexto('figcaption', { className: 'dg-figura-pie' }, pie),
  );
  figura.setAttribute('aria-labelledby', id);
  return figura;
}

/** Las barras de la variación anual: la longitud es el tamaño del cambio y las caídas llevan su propia marca. */
function filasDeVariacion(/** @type {GrupoDeEmpleo[]} */ grupos) {
  const tope = Math.max(...grupos.map(({ variacion }) => Math.abs(variacion)));
  return grupos.map(({ codigo, variacion }) => {
    const fila = filaDeComparacion(
      nombreDelGrupo(codigo),
      Math.abs(variacion),
      () => variacionEscrita(variacion),
      tope || 1,
    );
    fila.classList.toggle('dg-fila-baja', variacion < 0);
    return fila;
  });
}

/** Lo que dicen las cifras del empleo: el grupo más numeroso, el que más gana y el que más pierde. */
function lecturaDelEmpleo(/** @type {Empleo} */ { personas, grupos }) {
  const mayor = grupos.reduce((a, b) => (b.personas > a.personas ? b : a));
  const sube = grupos.reduce((a, b) => (b.variacion > a.variacion ? b : a));
  const baja = grupos.reduce((a, b) => (b.variacion < a.variacion ? b : a));
  /** @type {[Parte, Parte][]} */
  const frases = [
    [
      nombreDelGrupo(mayor.codigo),
      traducible('datos-globales.empleo.lectura.mayor', {
        personas: miles(mayor.personas),
        parte: numeroEscrito((mayor.personas / personas) * CIEN, 0),
      }),
    ],
  ];
  if (sube.variacion > 0) {
    frases.push([
      nombreDelGrupo(sube.codigo),
      traducible('datos-globales.empleo.lectura.sube', { variacion: variacionEscrita(sube.variacion) }),
    ]);
  }
  if (baja.variacion < 0) {
    frases.push([
      nombreDelGrupo(baja.codigo),
      traducible('datos-globales.empleo.lectura.baja', { variacion: variacionEscrita(baja.variacion) }),
    ]);
  }
  return frases;
}

/** «¿Cuánta gente trabaja en Cataluña y en qué?» @param {ResumenTrabajo} trabajo @returns {HTMLElement} */
export function capituloEmpleo({ empleo }) {
  const [anio = '', trimestre = ''] = empleo.periodo.split('T');
  const fuente = traducible('datos-globales.empleo.fuente', { trimestre, anio });
  const mayor = Math.max(...empleo.grupos.map(({ personas }) => personas));
  const porTamano = [...empleo.grupos].sort((a, b) => b.personas - a.personas);
  const porVariacion = [...empleo.grupos].sort((a, b) => b.variacion - a.variacion);
  return capitulo({
    id: 'empleo',
    numero: numeroDelCapitulo('empleo'),
    tema: traducible('datos-globales.empleo.tema'),
    pregunta: traducible('datos-globales.empleo.pregunta'),
    titular: traducible('datos-globales.empleo.titular', { millones: millones(empleo.personas) }),
    entradilla: [
      traducible(`datos-globales.empleo.entradilla.${empleo.variacion < 0 ? 'baja' : 'sube'}`, {
        variacion: porcentajeEscrito(Math.abs(empleo.variacion)),
      }),
      traducible('datos-globales.empleo.entradilla.grupos'),
    ],
    figuras: [
      figuraDeBarras({
        id: 'dg-empleo-grupos',
        titulo: traducible('datos-globales.empleo.grupos.titulo'),
        sub: traducible('datos-globales.empleo.grupos.sub'),
        filas: porTamano.map(({ codigo, personas }) =>
          filaDeComparacion(nombreDelGrupo(codigo), personas, miles, mayor),
        ),
        pie: fuente,
      }),
      figuraDeBarras({
        id: 'dg-empleo-variacion',
        titulo: traducible('datos-globales.empleo.variacion.titulo'),
        sub: traducible('datos-globales.empleo.variacion.sub'),
        filas: filasDeVariacion(porVariacion),
        pie: fuente,
      }),
    ],
    lectura: lecturaDelEmpleo(empleo),
  });
}

/** El periodo «AAAA-MM/AAAA-MM» como «MM/AAAA» de inicio y de fin, igual en los dos idiomas. @param {string} periodo */
function mesesDelPeriodo(periodo) {
  const [desde = '', hasta = ''] = periodo.split('/').map((mes) => mes.split('-').reverse().join('/'));
  return { desde, hasta };
}

/**
 * Las dos figuras de la contratación, de cada 100 contratos: indefinidos frente a temporales y jornada completa frente
 * a parcial. @param {Contratacion} contratacion @param {Parte} fuente
 */
function figurasDeLaContratacion({ indefinidos, parcial }, fuente) {
  return [
    figuraDeBarras({
      id: 'dg-contratacion-tipo',
      titulo: traducible('datos-globales.contratacion.tipo.titulo'),
      sub: traducible('datos-globales.contratacion.de-cada-cien'),
      filas: [
        filaDeComparacion(traducible('datos-globales.contratacion.indefinidos'), indefinidos),
        filaDeComparacion(traducible('datos-globales.contratacion.temporales'), CIEN - indefinidos),
      ],
      pie: fuente,
    }),
    figuraDeBarras({
      id: 'dg-contratacion-jornada',
      titulo: traducible('datos-globales.contratacion.jornada.titulo'),
      sub: traducible('datos-globales.contratacion.de-cada-cien'),
      filas: [
        filaDeComparacion(traducible('datos-globales.contratacion.completa'), CIEN - parcial),
        filaDeComparacion(traducible('datos-globales.contratacion.parcial'), parcial),
      ],
      pie: fuente,
    }),
  ];
}

/** «¿Cuánto se contrata y con qué contratos?» @param {ResumenTrabajo} trabajo @returns {HTMLElement} */
export function capituloContratacion({ contratacion }) {
  const fuente = traducible('datos-globales.contratacion.fuente', mesesDelPeriodo(contratacion.periodo));
  return capitulo({
    id: 'contratacion',
    numero: numeroDelCapitulo('contratacion'),
    tema: traducible('datos-globales.contratacion.tema'),
    pregunta: traducible('datos-globales.contratacion.pregunta'),
    titular: traducible('datos-globales.contratacion.titular', {
      millones: millones(contratacion.contratos),
      indefinidos: numeroEscrito(contratacion.indefinidos, 0),
    }),
    entradilla: [
      traducible('datos-globales.contratacion.entradilla', {
        personas: millones(contratacion.personas),
        porPersona: numeroEscrito(contratacion.porPersona),
      }),
      traducible('datos-globales.contratacion.entradilla.aviso'),
    ],
    figuras: figurasDeLaContratacion(contratacion, fuente),
    lectura: [
      [
        traducible('datos-globales.contratacion.lectura.temporales.titulo'),
        traducible('datos-globales.contratacion.lectura.temporales', { dias: contratacion.diasTemporales }),
      ],
      [
        traducible('datos-globales.contratacion.lectura.personas.titulo'),
        traducible(`datos-globales.contratacion.lectura.personas.${contratacion.variacion < 0 ? 'baja' : 'sube'}`, {
          variacion: porcentajeEscrito(Math.abs(contratacion.variacion)),
        }),
      ],
      [
        traducible('datos-globales.contratacion.lectura.demandantes.titulo'),
        traducible('datos-globales.contratacion.lectura.demandantes', { personas: miles(contratacion.demandantes) }),
      ],
    ],
  });
}
