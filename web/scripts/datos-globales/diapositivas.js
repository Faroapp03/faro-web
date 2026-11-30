// Los ocho capítulos de «Datos globales · Cataluña», cada uno como una diapositiva: la pregunta, una tarjeta que la
// responde con un gráfico que lo demuestra y dos tarjetas más que lo explican. Del 01 al 04, el trabajo en Cataluña
// (aquí, y el 04 en diapositivas-evolucion.js); del 05 al 07, la IA en el trabajo (diapositivas-ia.js), y en el 08, la
// brecha de género (diapositivas-brecha.js). Las piezas comunes con la UE están en diapositivas-piezas.js.
//
// Las respuestas se escriben con las cifras: una afirmación («más del doble», «sí, hay brecha») solo se escribe si los
// datos la sostienen; si no, se escribe la variante neutra. Un capítulo sin sus cifras no se pinta.
import { numeroEscrito } from './cifras.js';
import { brecha } from './diapositivas-brecha.js';
import { diapositivaDeEvolucion } from './diapositivas-evolucion.js';
import { empresas, exposicion, uso } from './diapositivas-ia.js';
import { CIEN, euros, explicacionDelEmpleo, pct, pct0, pilaDeContratos, seccionDe, t } from './diapositivas-piezas.js';
import { barraApilada, barras, barrasDivergentes, columnas, tiraDeMeses } from './graficos-diapositiva.js';
import { miles, millones, nombreDelGrupo, variacionEscrita } from './trabajo.js';

/**
 * @import { DatosGlobales } from './datos.js'
 * @import { Contratacion, Estudios, EstudiosOcupados, GrupoDeEmpleo, ResumenTrabajo } from './trabajo.js'
 * @import { ResumenCursos } from './cursos.js'
 * @import { Parte } from '../textos.js'
 * @import { Diapositiva, Prueba } from './diapositivas-piezas.js'
 */

/** «09/2026» a partir de «2026-09». @param {string} mes */
const mesEscrito = (mes) => mes.split('-').reverse().join('/');

// ——— 01 a 04 · El trabajo en Cataluña ———

/** 01 · La tarjeta de los grandes grupos, del que más personas emplea al que menos. @param {GrupoDeEmpleo[]} grupos @param {Parte} fuente @returns {Prueba} */
function pruebaDeLosGrupos(grupos, fuente) {
  const porTamano = [...grupos].sort((a, b) => b.personas - a.personas);
  return {
    titulo: t('empleo.tres.titulo'),
    grafico: barras(
      porTamano.map(({ codigo, personas }) => ({ etiqueta: nombreDelGrupo(codigo), valor: personas })),
      (valor) => t('empleo.personas', { cifra: miles(valor) }),
    ),
    lectura: t('empleo.tres.lectura'),
    fuente,
  };
}

/** 01 · La tarjeta de los estudios de las personas con empleo (Censo). @param {EstudiosOcupados} estudios @returns {Prueba} */
function pruebaDeLosEstudios(estudios) {
  return {
    titulo: t('empleo.estudios.titulo', { universitarios: numeroEscrito(estudios.universitarios, 0) }),
    grafico: barraApilada(
      [
        { etiqueta: t('empleo.estudios.obligatoria'), valor: estudios.obligatoria, tono: 'nivel-2' },
        { etiqueta: t('empleo.estudios.bachillerato'), valor: estudios.bachillerato, tono: 'nivel-3' },
        { etiqueta: t('empleo.estudios.fp'), valor: estudios.fp, tono: 'nivel-4' },
        { etiqueta: t('empleo.estudios.universitarios'), valor: estudios.universitarios, tono: 'nivel-5' },
      ],
      pct0,
    ),
    lectura: t('empleo.estudios.lectura'),
    fuente: t('fuente.censo'),
  };
}

/** 01 · ¿Cuánta gente trabaja en Cataluña, y en qué? @param {ResumenTrabajo} trabajo @returns {Diapositiva} */
function empleo({ empleo: e, estudiosOcupados: estudios }) {
  const porCambio = [...e.grupos].sort((a, b) => b.variacion - a.variacion);
  const [anio = '', trimestre = ''] = e.periodo.split('T');
  const fuente = t('fuente.epa', { anio, trimestre });
  return {
    id: 'empleo',
    tema: t('empleo.tema'),
    respuesta: t(`empleo.respuesta.${e.variacion < 0 ? 'baja' : 'sube'}`, {
      millones: millones(e.personas),
      variacion: pct(Math.abs(e.variacion)),
    }),
    explicacion: explicacionDelEmpleo(porCambio),
    principal: {
      titulo: t('empleo.cambio'),
      grafico: barrasDivergentes(
        porCambio.map(({ codigo, variacion }) => ({ etiqueta: nombreDelGrupo(codigo), valor: variacion })),
        variacionEscrita,
        t('empleo.cambio'),
      ),
    },
    fuente,
    pruebas: [pruebaDeLosGrupos(e.grupos, fuente), pruebaDeLosEstudios(estudios)],
  };
}

/** 02 · Las tarjetas de los contratos por persona y de lo que dura un contrato temporal. @param {Contratacion} c @param {Parte} fuente @returns {Prueba[]} */
function pruebasDeLaContratacion(c, fuente) {
  return [
    {
      titulo: t('contratacion.personas.titulo'),
      grafico: barras(
        [
          { etiqueta: t('contratacion.contratos'), valor: c.contratos },
          { etiqueta: t('contratacion.personas'), valor: c.personas, tono: 'gris' },
        ],
        (valor) => `${millones(valor)}\u00a0M`,
      ),
      lectura: t('contratacion.personas.lectura', { porPersona: numeroEscrito(c.porPersona) }),
      fuente,
    },
    {
      titulo: t('contratacion.duracion.titulo', { dias: c.diasTemporales }),
      grafico: tiraDeMeses(c.diasTemporales, { rotulo: t('contratacion.duracion.rotulo') }),
      lectura: t('contratacion.duracion.lectura'),
      fuente,
    },
  ];
}

/** 02 · ¿Cómo se contrata? @param {ResumenTrabajo} trabajo @returns {Diapositiva} */
function contratacion({ contratacion: c }) {
  const [desde = '', hasta = ''] = c.periodo.split('/').map(mesEscrito);
  const fuente = t('fuente.observatori', { desde, hasta });
  const temporales = CIEN - c.indefinidos;
  return {
    id: 'contratacion',
    tema: t('contratacion.tema'),
    respuesta: t(`contratacion.respuesta.${temporales > c.indefinidos ? 'temporales' : 'indefinidos'}`, {
      millones: millones(c.contratos),
      indefinidos: numeroEscrito(c.indefinidos),
    }),
    explicacion: t('contratacion.explicacion', {
      indefinidos: numeroEscrito(c.indefinidos),
      dias: c.diasTemporales,
      porPersona: numeroEscrito(c.porPersona),
    }),
    principal: { titulo: t('contratacion.principal'), grafico: pilaDeContratos(c.indefinidos, temporales, c.parcial) },
    fuente,
    pruebas: pruebasDeLaContratacion(c, fuente),
  };
}

/**
 * 03 · Las tarjetas del salario según la edad y según el gran grupo, del que más cobra al que menos.
 * @param {Estudios} s @param {Parte} fuente @returns {Prueba[]}
 */
function pruebasDelSalario(s, fuente) {
  const joven = s.edades[0];
  const porGrupo = [...s.grupos].sort((a, b) => b.euros - a.euros);
  const alto = porGrupo[0];
  const bajo = porGrupo.at(-1);
  if (!joven || !alto || !bajo) {
    throw new Error('Faltan los salarios de Cataluña por estudios, edad o grupo');
  }
  return [
    {
      titulo: t('salarios.edad.titulo'),
      grafico: columnas(
        s.edades.map(({ id, euros: e }) => ({ etiqueta: t(`salarios.edad.${id}`), valor: e })),
        euros,
      ),
      lectura: t('salarios.edad.lectura', { joven: euros(joven.euros), media: euros(s.media) }),
      fuente,
    },
    {
      titulo: t('salarios.grupo.titulo', { alto: euros(alto.euros), bajo: euros(bajo.euros) }),
      grafico: barras(
        porGrupo.map(({ codigo, euros: e }) => ({ etiqueta: nombreDelGrupo(codigo), valor: e })),
        euros,
      ),
      lectura: t('salarios.grupo.lectura'),
      fuente,
    },
  ];
}

/** 03 · ¿Cuánto se cobra? @param {ResumenTrabajo} trabajo @returns {Diapositiva} */
function salarios({ estudios: s }) {
  const fuente = t('fuente.ees', { anio: s.anio });
  const primero = s.niveles[0];
  const ultimoNivel = s.niveles.at(-1);
  const creciente = s.niveles.every(({ euros: e }, i) => i === 0 || e > (s.niveles[i - 1]?.euros ?? 0));
  if (!primero || !ultimoNivel) {
    throw new Error('Faltan los salarios de Cataluña por estudios, edad o grupo');
  }
  const pruebas = pruebasDelSalario(s, fuente);
  return {
    id: 'salarios',
    tema: t('salarios.tema'),
    respuesta: t(`salarios.respuesta${creciente ? '' : '.neutra'}`, { media: euros(s.media) }),
    explicacion: t('salarios.explicacion', { veces: numeroEscrito(ultimoNivel.euros / primero.euros) }),
    principal: {
      titulo: t('salarios.estudios'),
      grafico: columnas(
        s.niveles.map(({ id, euros: e }) => ({ etiqueta: t(`salarios.nivel.${id}`), valor: e })),
        euros,
        t('salarios.estudios'),
      ),
    },
    fuente,
    pruebas,
  };
}

/** 04 · ¿Mejora el empleo? @param {ResumenTrabajo} trabajo @returns {Diapositiva} */
function evolucion(trabajo) {
  return diapositivaDeEvolucion(trabajo);
}

/**
 * Los ocho capítulos, en orden. Los que no tienen sus cifras se quedan fuera.
 * @param {DatosGlobales} datos @param {ResumenTrabajo} trabajo @param {ResumenCursos | null} cursos
 */
export function diapositivasDelDossier(datos, trabajo, cursos) {
  const todas = [
    empleo(trabajo),
    contratacion(trabajo),
    salarios(trabajo),
    evolucion(trabajo),
    empresas(datos),
    uso(datos, cursos),
    exposicion(trabajo),
    brecha(datos, trabajo),
  ].filter(/** @returns {d is Diapositiva} */ (d) => d !== null);
  return {
    secciones: todas.map(seccionDe),
    ids: todas.map(({ id }) => id),
  };
}
