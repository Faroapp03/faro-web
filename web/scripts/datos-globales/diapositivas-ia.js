// Los capítulos 05 a 07 de «Datos globales · Cataluña» (diapositivas.js), la IA en el trabajo: cuántas empresas la
// usan, quién la usa para trabajar y qué trabajos están más expuestos. Como en el resto del dossier, una afirmación solo
// se escribe si las cifras la sostienen.
import { crear } from '../dom.js';
import { traducible } from '../textos.js';
import { CODIGO_DE_LA_UE, CODIGO_PROPIO, INDICADORES as ID, serieComparable } from './capitulos.js';
import { numeroEscrito } from './cifras.js';
import { comparacionDeTerritorios } from './clasificacion.js';
import { anioDeLaComparacion, cifraDelAnio } from './comparacion.js';
import {
  CIEN,
  enlaceACursos,
  graficoDeExposicion,
  MANUALES,
  MARGEN,
  OFICINA,
  ordenPorExposicion,
  pct,
  pruebaDeLosNiveles,
  t,
  ultimo,
} from './diapositivas-piezas.js';
import { barras, barrasDivergentes, columnas } from './graficos-diapositiva.js';
import { lineas } from './graficos-lineas.js';
import { nombreDelGrupo, variacionEscrita } from './trabajo.js';

/**
 * @import { DatosGlobales, Valor } from './datos.js'
 * @import { Empleo, ResumenTrabajo } from './trabajo.js'
 * @import { ResumenCursos } from './cursos.js'
 * @import { Parte } from '../textos.js'
 * @import { Diapositiva, Prueba } from './diapositivas-piezas.js'
 */

/** Los establecimientos según quién trabaja en ellos: el indicador de cada uno y la clave de su texto. */
const ESTABLECIMIENTOS = Object.freeze([
  [ID.cualificado, 'cualificado'],
  [ID.directivos, 'directivos'],
  [ID.pocoCualificado, 'poco'],
]);

/**
 * 05 · La línea de las empresas de Cataluña que usan IA y, si tiene todos los años, la de la UE, discontinua.
 * @param {Valor[]} propia @param {Valor[]} ue
 */
function lineaDeLasEmpresas(propia, ue) {
  const anios = propia.map(({ anio: a }) => a);
  const deLaUe = anios.map((a) => ue.find((v) => v.anio === a)?.valor ?? null);
  return lineas({
    marcas: anios.map(String),
    series: [
      { nombre: t('cataluna'), valores: propia.map(({ valor }) => valor), tono: 'propio', rotular: 'todos' },
      ...(deLaUe.every((v) => v !== null)
        ? [{ nombre: t('ue'), valores: /** @type {number[]} */ (deLaUe), tono: 'ue', discontinua: true }]
        : []),
    ],
    escribir: (valor) => numeroEscrito(valor),
    nombre: t('empresas.principal'),
    ejes: anios.map(String),
  });
}

/**
 * 05 · La tarjeta de los establecimientos que usan IA según quién trabaja en ellos, si están todas sus cifras.
 * @param {DatosGlobales} datos @returns {Prueba[]}
 */
function pruebasDeDentro(datos) {
  const establecimientos = ESTABLECIMIENTOS.flatMap(([id = '', clave = '']) => {
    const dato = ultimo(datos, id);
    return dato ? [{ etiqueta: t(`empresas.dentro.${clave}`), valor: dato.valor, anio: dato.anio }] : [];
  });
  if (establecimientos.length !== ESTABLECIMIENTOS.length) {
    return [];
  }
  return [
    {
      titulo: t('empresas.dentro.titulo'),
      grafico: barras(establecimientos, pct, { maximo: CIEN }),
      lectura: t('empresas.dentro.lectura', { anio: establecimientos[0]?.anio ?? '' }),
      fuente: t('fuente.idescat.clima'),
    },
  ];
}

/**
 * 05 · La variante de la explicación: por encima de la media europea, frente a ella o, sin su cifra del año, sin
 * nombrarla. @param {boolean} porEncima @param {number | null} ueActual
 */
function varianteDeLaExplicacion(porEncima, ueActual) {
  if (ueActual === null) {
    return '.sin-ue';
  }
  return porEncima ? '.encima' : '';
}

/** 05 · ¿Cuántas empresas usan IA? @param {DatosGlobales} datos @returns {Diapositiva | null} */
export function empresas(datos) {
  const propia = serieComparable(datos, CODIGO_PROPIO, ID.empresas);
  const ue = serieComparable(datos, CODIGO_DE_LA_UE, ID.empresas);
  const primero = propia[0];
  const actual = propia.at(-1);
  const anio = anioDeLaComparacion(datos, ID.empresas);
  if (!primero || !actual || anio === null || propia.length < 2) {
    return null;
  }
  const ueActual = cifraDelAnio(datos, CODIGO_DE_LA_UE, ID.empresas, actual.anio);
  const doble = actual.valor >= primero.valor * 2;
  const porEncima = ueActual !== null && actual.valor - ueActual >= MARGEN;
  return {
    id: 'empresas',
    tema: t('empresas.tema'),
    respuesta: t(`empresas.respuesta${doble ? '.doble' : ''}`, {
      cifra: numeroEscrito(actual.valor, 0),
      antes: primero.anio,
    }),
    explicacion: t(`empresas.explicacion${varianteDeLaExplicacion(porEncima, ueActual)}`, {
      antes: numeroEscrito(primero.valor),
      anio: primero.anio,
      ahora: numeroEscrito(actual.valor),
      ue: ueActual === null ? '' : numeroEscrito(ueActual),
    }),
    principal: { titulo: t('empresas.principal'), grafico: lineaDeLasEmpresas(propia, ue) },
    fuente: t('fuente.eurostat', { anio: actual.anio }),
    pruebas: [
      {
        titulo: t(`empresas.europa.titulo${porEncima ? '.encima' : ''}`),
        grafico: comparacionDeTerritorios(datos, (codigo) => cifraDelAnio(datos, codigo, ID.empresas, anio), pct),
        lectura: t('empresas.europa.lectura', { anio }),
        fuente: traducible('datos-globales.esencial.fuente.eurostat'),
      },
      ...pruebasDeDentro(datos),
    ],
  };
}

/**
 * 06 · Lo que frena el uso: quien no la usa porque no sabe, en total y por ocupación, y el enlace a los cursos.
 * @param {DatosGlobales} datos @param {Valor} noSabe @param {ResumenCursos | null} cursos
 */
function loQueFrena(datos, noSabe, cursos) {
  const noSabeManual = ultimo(datos, ID.noSabeManual);
  const noSabeNoManual = ultimo(datos, ID.noSabeNoManual);
  return crear(
    'div',
    { className: 'dg-diapo-pila' },
    barras(
      [
        { etiqueta: t('uso.frena.todos'), valor: noSabe.valor },
        ...(noSabeManual
          ? [{ etiqueta: traducible('datos-globales.ocupacion.manual'), valor: noSabeManual.valor }]
          : []),
        ...(noSabeNoManual
          ? [{ etiqueta: traducible('datos-globales.ocupacion.no-manual'), valor: noSabeNoManual.valor, tono: 'gris' }]
          : []),
      ],
      pct,
      { maximo: CIEN },
    ),
    enlaceACursos(cursos),
  );
}

/**
 * 06 · Las tarjetas del uso: comparado con Europa y lo que lo frena.
 * @param {DatosGlobales} datos @param {{anio: number, noSabe: Valor, fuente: Parte}} uso
 * @param {ResumenCursos | null} cursos @returns {Prueba[]}
 */
function pruebasDelUso(datos, { anio, noSabe, fuente }, cursos) {
  return [
    {
      titulo: t('uso.europa.titulo'),
      grafico: comparacionDeTerritorios(datos, (codigo) => cifraDelAnio(datos, codigo, ID.personasTrabajo, anio), pct),
      lectura: t('uso.europa.lectura', { anio }),
      fuente: traducible('datos-globales.esencial.fuente.idescat'),
    },
    {
      titulo: t('uso.frena.titulo', { cifra: numeroEscrito(noSabe.valor, 0) }),
      grafico: loQueFrena(datos, noSabe, cursos),
      lectura: t('uso.frena.lectura'),
      fuente,
    },
  ];
}

/** 06 · ¿Quién usa la IA para trabajar? @param {DatosGlobales} datos @param {ResumenCursos | null} cursos @returns {Diapositiva | null} */
export function uso(datos, cursos) {
  const trabajo = ultimo(datos, ID.personasTrabajo);
  const noManual = ultimo(datos, ID.noManual);
  const manual = ultimo(datos, ID.manual);
  const tic = ultimo(datos, ID.ticCataluna);
  const noSabe = ultimo(datos, ID.noSabe);
  const anio = anioDeLaComparacion(datos, ID.personasTrabajo);
  if (!trabajo || !noManual || !manual || !noSabe || anio === null) {
    return null;
  }
  const mas = noManual.valor - manual.valor >= MARGEN;
  const fuente = t('fuente.idescat', { anio: noManual.anio });
  return {
    id: 'uso',
    tema: t('uso.tema'),
    respuesta: t(`uso.respuesta${mas ? '' : '.neutra'}`, { cifra: numeroEscrito(trabajo.valor, 0) }),
    explicacion: t(`uso.explicacion${mas ? '' : '.neutra'}`, {
      veces: numeroEscrito(noManual.valor / manual.valor),
      noSabe: numeroEscrito(noSabe.valor, 0),
    }),
    principal: {
      titulo: t('uso.principal'),
      grafico: columnas(
        [
          ...(tic ? [{ etiqueta: t('uso.tic'), valor: tic.valor }] : []),
          { etiqueta: traducible('datos-globales.ocupacion.no-manual'), valor: noManual.valor },
          { etiqueta: traducible('datos-globales.ocupacion.manual'), valor: manual.valor, tono: 'gris' },
        ],
        pct,
        t('uso.principal'),
      ),
    },
    fuente,
    pruebas: pruebasDelUso(datos, { anio, noSabe, fuente }, cursos),
  };
}

/**
 * 07 · La tarjeta del empleo de oficina, si es el gran grupo que más empleo pierde: su cambio frente al del total.
 * @param {Empleo} e @returns {Prueba[]}
 */
function pruebasDeLaOficina(e) {
  const empleoOficina = e.grupos.find(({ codigo }) => codigo === OFICINA);
  const oficinaPierde =
    empleoOficina !== undefined && empleoOficina.variacion === Math.min(...e.grupos.map(({ variacion }) => variacion));
  if (!(oficinaPierde && empleoOficina)) {
    return [];
  }
  return [
    {
      titulo: t('exposicion.empleo.titulo'),
      grafico: barrasDivergentes(
        [
          { etiqueta: t('exposicion.empleo.total'), valor: e.variacion },
          { etiqueta: nombreDelGrupo(OFICINA), valor: empleoOficina.variacion },
        ],
        variacionEscrita,
      ),
      lectura: t('exposicion.empleo.lectura'),
      fuente: t('fuente.epa.corta'),
    },
  ];
}

/** 07 · ¿Qué trabajos están más expuestos a la IA? @param {ResumenTrabajo} trabajo @returns {Diapositiva} */
export function exposicion({ exposicion: x, empleo: e }) {
  const orden = ordenPorExposicion(x.grupos);
  const oficina = x.grupos.find(({ codigo }) => codigo === OFICINA);
  const manuales = x.grupos.filter(({ codigo }) => MANUALES.includes(codigo));
  const manualesAltos = manuales.reduce((suma, { altos }) => suma + altos, 0);
  const masExpuesta = orden[0]?.codigo === OFICINA && oficina !== undefined && manualesAltos === 0;
  const fuente = t('fuente.cambra');
  return {
    id: 'exposicion',
    tema: t('exposicion.tema'),
    respuesta: t(`exposicion.respuesta${masExpuesta ? '' : '.neutra'}`),
    explicacion: t(`exposicion.explicacion${masExpuesta ? '' : '.neutra'}`, {
      altos: oficina?.altos ?? 0,
      grupos: oficina?.grupos ?? 0,
      maximo: oficina?.niveles[4] ?? 0,
    }),
    principal: { titulo: t('exposicion.principal'), grafico: graficoDeExposicion(orden) },
    fuente,
    pruebas: [pruebaDeLosNiveles(x.grupos, String, fuente), ...pruebasDeLaOficina(e)],
  };
}
