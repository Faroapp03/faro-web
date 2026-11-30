// Los capítulos 05 a 07 de «Datos globales · Unión Europea» (diapositivas-ue.js), la IA en el trabajo con las cifras de
// la UE-27 (datos-globales.json): cuántas empresas la usan, quién la usa para trabajar y qué trabajos están más
// expuestos, con el índice de la OIT. La UE se compara con sus cuatro países más grandes.
import { crear } from '../dom.js';
import { conVersiones, traducible } from '../textos.js';
import { CODIGO_DE_LA_UE, CODIGO_PROPIO, serieComparable } from './capitulos.js';
import { numeroEscrito } from './cifras.js';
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
  u,
  ultimoUe,
} from './diapositivas-piezas.js';
import { conTexto } from './ficha.js';
import { barras, barrasDivergentes, columnas } from './graficos-diapositiva.js';
import { lineas } from './graficos-lineas.js';
import { nombreDelGrupo, variacionEscrita } from './trabajo.js';

/**
 * @import { DatosGlobales } from './datos.js'
 * @import { ResumenCursos } from './cursos.js'
 * @import { Parte } from '../textos.js'
 * @import { Prueba } from './diapositivas-piezas.js'
 * @import { ResumenUe } from './diapositivas-ue.js'
 * @typedef {{codigo: string, valor: number, nombre: Parte}} FilaDeLaComparacion
 */

/** Los cuatro países más grandes de la UE, con los que se compara como Cataluña se compara con ellos. */
const PAISES = Object.freeze(['DEU', 'ESP', 'FRA', 'ITA']);
/** El primer año de la serie de las empresas de la UE que usan IA que enseña la diapositiva. */
const PRIMER_ANIO_DE_IA_EN_EMPRESAS = 2023;
/** «Más de la mitad» de las grandes empresas usan IA: más de 50 de cada 100. */
const LA_MITAD = 50;

/** La clase de una fila de la comparación: la de la UE es la propia y la de Cataluña, la de referencia. @param {string} codigo */
function claseDeLaFila(codigo) {
  if (codigo === CODIGO_DE_LA_UE) {
    return ' dg-comparacion-fila--propia';
  }
  return codigo === CODIGO_PROPIO ? ' dg-comparacion-fila--referencia' : '';
}

/** Una fila de la comparación: el territorio, su cifra y su barra sobre 100. @param {FilaDeLaComparacion} fila */
function filaDeLaComparacion({ codigo, valor, nombre }) {
  const tramo = crear('span', { className: 'ib-barra-tramo' });
  tramo.style.setProperty('--ancho', `${Math.max(0, Math.min(CIEN, valor))}%`);
  const pista = crear('span', { className: 'ib-carta-pista' }, tramo);
  pista.setAttribute('aria-hidden', 'true');
  const fila = crear(
    'li',
    { className: `dg-comparacion-fila${claseDeLaFila(codigo)}` },
    conTexto('span', {}, nombre),
    crear('strong', { textContent: pct(valor) }),
    pista,
  );
  fila.dataset.territorio = codigo;
  return fila;
}

/**
 * La comparación de Cataluña con sus países («Comparada con Europa»), al revés: la UE con sus cuatro países más grandes,
 * con la UE como fila propia (en azul) y Cataluña al final como referencia, como la UE en la página de Cataluña.
 * @param {DatosGlobales} datos @param {string} id
 */
function comparadaConSusPaises(datos, id) {
  const filas = [CODIGO_DE_LA_UE, ...PAISES, CODIGO_PROPIO].flatMap((codigo) => {
    const valor = serieComparable(datos, codigo, id).at(-1)?.valor;
    const territorio = datos.territorios.find((candidato) => candidato.codigo === codigo);
    return valor === undefined || !territorio ? [] : [{ codigo, valor, nombre: conVersiones(territorio.nombre) }];
  });
  return {
    filas,
    lista: crear(
      'ul',
      { className: 'dg-comparacion-barras' },
      ...[
        ...filas.filter(({ codigo }) => codigo !== CODIGO_PROPIO).sort((a, b) => b.valor - a.valor),
        ...filas.filter(({ codigo }) => codigo === CODIGO_PROPIO),
      ].map(filaDeLaComparacion),
    ),
  };
}

/**
 * 05 · La tarjeta de las empresas que usan IA según su tamaño; en las grandes, si pasan de la mitad, el título lo dice.
 * Sin la cifra de las grandes, de las que habla el título, no hay tarjeta.
 * @param {DatosGlobales} datos @param {Parte} fuente @returns {Prueba[]}
 */
function pruebasDelTamano(datos, fuente) {
  const tamanos = [
    { id: '10-49', valor: ultimoUe(datos, 'empresas-ia-10-49')?.valor },
    { id: '50-249', valor: ultimoUe(datos, 'empresas-ia-50-249')?.valor },
    { id: '250', valor: ultimoUe(datos, 'empresas-ia-250-o-mas')?.valor },
  ].flatMap(({ id, valor }) => (valor === undefined ? [] : [{ id, valor }]));
  const grandes = tamanos.find(({ id }) => id === '250')?.valor;
  if (grandes === undefined) {
    return [];
  }
  return [
    {
      titulo: u(`empresas.tamano.titulo${grandes > LA_MITAD ? '' : '.cifra'}`, { cifra: numeroEscrito(grandes, 0) }),
      grafico: barras(
        tamanos.map(({ id, valor }) => ({ etiqueta: u(`tamano.${id}`), valor })),
        pct,
        { maximo: CIEN },
      ),
      lectura: u('empresas.tamano.lectura'),
      fuente,
    },
  ];
}

/** 05 · ¿Cuántas empresas usan IA? @param {DatosGlobales} datos */
export function empresas(datos) {
  const fuente = t('fuente.eurostat');
  const serie = serieComparable(datos, CODIGO_DE_LA_UE, 'empresas-ia').filter(
    ({ anio }) => anio >= PRIMER_ANIO_DE_IA_EN_EMPRESAS,
  );
  const primero = serie[0];
  const ahora = serie.at(-1);
  if (!primero || !ahora) {
    return null;
  }
  const { filas, lista } = comparadaConSusPaises(datos, 'empresas-ia');
  const paises = filas.filter(({ codigo }) => PAISES.includes(codigo)).sort((a, b) => b.valor - a.valor);
  const mas = paises[0];
  const menos = paises.at(-1);
  return {
    id: 'empresas',
    tema: t('empresas.tema'),
    respuesta: t(`empresas.respuesta${ahora.valor > primero.valor * 2 ? '.doble' : ''}`, {
      cifra: numeroEscrito(ahora.valor, 0),
      antes: String(primero.anio),
    }),
    explicacion: u(mas && menos ? 'empresas.explicacion' : 'empresas.explicacion.sola', {
      antes: numeroEscrito(primero.valor),
      anio: String(primero.anio),
      ahora: numeroEscrito(ahora.valor),
      mas: mas?.nombre ?? '',
      maximo: numeroEscrito(mas?.valor ?? 0),
      menos: menos?.nombre ?? '',
      minimo: numeroEscrito(menos?.valor ?? 0),
    }),
    principal: {
      titulo: t('empresas.principal'),
      grafico: lineas({
        marcas: serie.map(({ anio }) => String(anio)),
        series: [{ nombre: u('ue'), valores: serie.map(({ valor }) => valor), tono: 'propio', rotular: 'todos' }],
        escribir: pct,
        nombre: t('empresas.principal'),
      }),
    },
    fuente,
    pruebas: [
      { titulo: u('paises.titulo'), grafico: lista, lectura: t('empresas.europa.lectura'), fuente },
      ...pruebasDelTamano(datos, fuente),
    ],
  };
}

/**
 * 06 · Las tarjetas del uso: comparado con sus países y por qué no la usa quien no la usa, con el enlace a los cursos.
 * @param {DatosGlobales} datos @param {number} noSabe @param {ResumenCursos | null} cursos @returns {Prueba[]}
 */
function pruebasDelUso(datos, noSabe, cursos) {
  const fuente = t('fuente.eurostat');
  const motivos = [
    { id: 'necesita', indicador: 'ia-generativa-no-la-usa-no-la-necesita', tono: 'gris' },
    { id: 'no-sabe', indicador: 'ia-generativa-no-la-usa-no-sabe-usarla' },
    { id: 'no-sabia', indicador: 'ia-generativa-no-la-usa-no-sabia-que-existia' },
    { id: 'privacidad', indicador: 'ia-generativa-no-la-usa-privacidad-seguridad', tono: 'gris' },
  ].flatMap(({ id, indicador, tono }) => {
    const cifra = ultimoUe(datos, indicador);
    return cifra ? [{ etiqueta: u(`motivo.${id}`), valor: cifra.valor, ...(tono ? { tono } : {}) }] : [];
  });
  return [
    {
      titulo: u('paises.titulo'),
      grafico: comparadaConSusPaises(datos, 'personas-ia-generativa-trabajo-usuarios-internet').lista,
      lectura: t('uso.europa.lectura'),
      // La cifra de Cataluña es del Idescat, como en la página de Cataluña.
      fuente: traducible('datos-globales.esencial.fuente.idescat'),
    },
    {
      titulo: t('uso.frena.titulo', { cifra: numeroEscrito(noSabe, 0) }),
      grafico: crear(
        'div',
        { className: 'dg-diapo-pila' },
        barras(motivos, pct, { maximo: CIEN }),
        enlaceACursos(cursos),
      ),
      lectura: u('uso.frena.lectura'),
      fuente,
    },
  ];
}

/** 06 · ¿Quién usa la IA para trabajar? @param {DatosGlobales} datos @param {ResumenCursos | null} cursos */
export function uso(datos, cursos) {
  const fuente = t('fuente.eurostat');
  const trabajo = ultimoUe(datos, 'personas-ia-generativa-trabajo-usuarios-internet');
  const manual = ultimoUe(datos, 'ia-generativa-trabajo-manual-usuarios-internet');
  const noManual = ultimoUe(datos, 'ia-generativa-trabajo-no-manual-usuarios-internet');
  const tic = ultimoUe(datos, 'ia-generativa-trabajo-tic-usuarios-internet');
  const noSabe = ultimoUe(datos, 'ia-generativa-no-la-usa-no-sabe-usarla');
  if (!trabajo || !manual || !noManual || !noSabe) {
    return null;
  }
  const mas = noManual.valor >= manual.valor + MARGEN;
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
    pruebas: pruebasDelUso(datos, noSabe.valor, cursos),
  };
}

/**
 * 07 · La tarjeta del empleo de oficina frente al del total; el título dice si es el gran grupo que más empleo pierde.
 * @param {ResumenUe['empleo']} e @returns {Prueba}
 */
function pruebaDeLaOficina(e) {
  const cambioOficina = e.grupos.find(({ codigo }) => codigo === OFICINA)?.variacion ?? 0;
  const laQueMasPierde = [...e.grupos].sort((a, b) => a.variacion - b.variacion)[0]?.codigo === OFICINA;
  return {
    titulo: laQueMasPierde
      ? t('exposicion.empleo.titulo')
      : u(`exposicion.empleo.titulo${cambioOficina < 0 ? '' : '.no'}`),
    grafico: barrasDivergentes(
      [
        { etiqueta: t('exposicion.empleo.total'), valor: e.variacion },
        { etiqueta: nombreDelGrupo(OFICINA), valor: cambioOficina },
      ],
      variacionEscrita,
    ),
    lectura: t('exposicion.empleo.lectura'),
    fuente: t('fuente.eurostat'),
  };
}

/** 07 · ¿Qué trabajos están más expuestos a la IA? Con el índice de la OIT. @param {ResumenUe} r */
export function exposicion({ exposicion: x, empleo: e }) {
  const orden = ordenPorExposicion(x.grupos);
  const oficina = x.grupos.find(({ codigo }) => codigo === OFICINA);
  const manualesAltos = x.grupos
    .filter(({ codigo }) => MANUALES.includes(codigo))
    .reduce((suma, { altos }) => suma + altos, 0);
  const masExpuesta = orden[0]?.codigo === OFICINA && oficina !== undefined && manualesAltos === 0;
  return {
    id: 'exposicion',
    tema: t('exposicion.tema'),
    respuesta: t(`exposicion.respuesta${masExpuesta ? '' : '.neutra'}`),
    explicacion: masExpuesta
      ? t('exposicion.explicacion', { grupos: oficina.grupos, altos: oficina.altos, maximo: oficina.niveles[4] ?? 0 })
      : t('exposicion.explicacion.neutra'),
    principal: { titulo: t('exposicion.principal'), grafico: graficoDeExposicion(orden) },
    fuente: u('fuente.oit'),
    pruebas: [pruebaDeLosNiveles(x.grupos, (valor) => numeroEscrito(valor, 0), u('fuente.oit')), pruebaDeLaOficina(e)],
  };
}
