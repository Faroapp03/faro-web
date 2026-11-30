// «Lo esencial» de «Datos globales · Unión Europea» (datos-globales-ue.html): cuatro cifras clave de la UE-27, cada una
// con su tema, la cifra con su unidad, su significado en una frase, una comparación en barras finas (los años
// comparables, las edades o la meta) y su fuente. Las personas se cuentan sobre toda la población de 16 a 74 años, y no
// sobre quienes usan internet como en «Cataluña y países»: lo dice la cabecera del bloque, escrita en la página. Una
// cifra clave sin sus cifras no se enseña.

import { crear } from '../dom.js';
import { traducible } from '../textos.js';
import { serieComparable } from './capitulos.js';
import { porcentajeEscrito } from './cifras.js';
import { filaDeComparacion } from './clasificacion.js';
import { cifraDelBloque, territorioPorCodigo, valorDe } from './datos.js';
import { conTexto } from './ficha.js';
import { anilloConCifra, parejaDeInforme, tarjetaDeInforme } from './tarjetas-informe.js';
import { CODIGO_DE_LA_UE, entero, millones, ue } from './union-europea-piezas.js';

/**
 * @import { DatosGlobales } from './datos.js'
 * @import { Parte } from '../textos.js'
 * @import { FilaMinima } from './dibujo.js'
 * @typedef {Omit<FilaMinima, 'texto'> & {texto: Parte}} FilaDeResumen
 */

/** Las edades de la comparación de personas: la más joven, una del medio y la mayor. */
const EDADES = Object.freeze(['16-24', '45-54', '65-74']);
/** Miles en un millón. */
const MILES_POR_MILLON = 1000;

/** @param {FilaDeResumen[]} filas @param {number} [maximo] */
function comparacion(filas, maximo = 100) {
  return crear(
    'ul',
    { className: 'dg-comparacion-barras' },
    ...filas.map(({ papel, nombre, valor, texto }) => {
      const fila = filaDeComparacion(nombre, valor, () => texto, maximo);
      fila.dataset.papel = papel;
      return fila;
    }),
  );
}

/** @param {{clave: string, visual: HTMLElement, significado: Parte, grafico: HTMLElement, conMeta?: boolean}} partes @param {string[] | undefined} capitulos */
function tarjetaUe({ clave, visual, significado, grafico, conMeta = false }, capitulos) {
  const titulo =
    clave === 'empresas' || clave === 'personas'
      ? traducible(`datos-globales.esencial.${clave}.nombre`)
      : traducible(`datos-globales.ue.esencial.${clave}.tema`);
  const id = `ue-${clave}`;
  const principal = tarjetaDeInforme({
    clave: id,
    capitulo: !capitulos || capitulos.includes(`dg-${id}`) ? id : undefined,
    titulo,
    visual,
    significado,
  });
  const pareja = parejaDeInforme(principal, {
    clave: id,
    grafico,
    fuente: traducible(conMeta ? 'datos-globales.ue.esencial.fuente.metas' : 'datos-globales.esencial.fuente.eurostat'),
  });
  pareja.classList.add('dg-esencial-tarjeta--ue');
  return pareja;
}

/** @param {number} miles */
function cifraEnMillones(miles) {
  return crear(
    'p',
    { className: 'dg-esencial-cifra dg-esencial-recuento' },
    millones(miles),
    ' ',
    conTexto('small', {}, traducible('datos-globales.ue.esencial.millones')),
  );
}

/** Las filas de una serie comparable de la UE, una por año. @param {DatosGlobales} datos @param {string} id @returns {FilaDeResumen[]} */
function filasDeAnios(datos, id) {
  return serieComparable(datos, CODIGO_DE_LA_UE, id).map(({ anio, valor }) => ({
    papel: 'ue',
    nombre: String(anio),
    valor,
    texto: porcentajeEscrito(valor),
  }));
}

/** La tarjeta de las empresas. @param {DatosGlobales} datos @param {string[] | undefined} capitulos @returns {HTMLLIElement[]} */
function empresas(datos, capitulos) {
  const ultimo = valorDe(datos, CODIGO_DE_LA_UE, 'empresas-ia');
  const filas = filasDeAnios(datos, 'empresas-ia');
  if (!ultimo || !filas.length) {
    return [];
  }
  return [
    tarjetaUe(
      {
        clave: 'empresas',
        visual: anilloConCifra(ultimo.valor, '%'),
        significado: traducible('datos-globales.ue.esencial.empresas', { cifra: entero(ultimo.valor) }),
        grafico: comparacion(filas),
      },
      capitulos,
    ),
  ];
}

/** La tarjeta de las personas, con tres edades. @param {DatosGlobales} datos @param {string[] | undefined} capitulos @returns {HTMLLIElement[]} */
function personas(datos, capitulos) {
  const ultimo = valorDe(datos, CODIGO_DE_LA_UE, 'personas-ia-generativa');
  /** @type {FilaDeResumen[]} */
  const filas = EDADES.flatMap((edad) => {
    const valor = ue(datos, `ia-generativa-${edad}`);
    return valor === null
      ? []
      : [
          {
            papel: 'resto',
            nombre: traducible(`datos-globales.ue.edad.${edad}`),
            valor,
            texto: porcentajeEscrito(valor),
          },
        ];
  });
  if (!ultimo || !filas.length) {
    return [];
  }
  return [
    tarjetaUe(
      {
        clave: 'personas',
        visual: anilloConCifra(ultimo.valor, '%'),
        significado: traducible('datos-globales.ue.esencial.personas', { cifra: entero(ultimo.valor) }),
        grafico: comparacion(filas),
      },
      capitulos,
    ),
  ];
}

/** La tarjeta de las capacidades digitales, con su meta. @param {DatosGlobales} datos @param {string[] | undefined} capitulos @returns {HTMLLIElement[]} */
function capacidades(datos, capitulos) {
  const ultimo = valorDe(datos, CODIGO_DE_LA_UE, 'capacidades-digitales-basicas');
  const meta = datos.metas.find(({ indicador }) => indicador === 'capacidades-digitales-basicas');
  const filas = filasDeAnios(datos, 'capacidades-digitales-basicas');
  if (!ultimo || !meta || !filas.length) {
    return [];
  }
  return [
    tarjetaUe(
      {
        clave: 'capacidades',
        conMeta: true,
        visual: anilloConCifra(ultimo.valor, '%'),
        significado: traducible('datos-globales.ue.esencial.capacidades', {
          cifra: entero(ultimo.valor),
          anio: meta.anio,
          meta: entero(meta.valor),
        }),
        grafico: comparacion(filas),
      },
      capitulos,
    ),
  ];
}

/** La tarjeta de los especialistas en TIC, frente a su meta. @param {DatosGlobales} datos @param {string[] | undefined} capitulos @returns {HTMLLIElement[]} */
function especialistas(datos, capitulos) {
  const recuento = datos.recuentos.find(({ id }) => id === 'especialistas-tic');
  const cifra = recuento ? cifraDelBloque(datos, recuento, CODIGO_DE_LA_UE) : null;
  const meta = datos.metas.find(({ indicador }) => indicador === 'especialistas-tic');
  if (!cifra || !meta) {
    return [];
  }
  /** @type {FilaDeResumen[]} */
  const filas = [
    {
      papel: 'ue',
      nombre: String(cifra.anio),
      valor: cifra.valor / MILES_POR_MILLON,
      texto: traducible('datos-globales.ue.esencial.cifra-millones', { cifra: millones(cifra.valor) }),
    },
    {
      papel: 'meta',
      nombre: traducible('datos-globales.ue.esencial.meta', { anio: meta.anio }),
      valor: meta.valor / MILES_POR_MILLON,
      texto: traducible('datos-globales.ue.esencial.cifra-millones', { cifra: millones(meta.valor) }),
    },
  ];
  return [
    tarjetaUe(
      {
        clave: 'especialistas',
        conMeta: true,
        visual: cifraEnMillones(cifra.valor),
        significado: traducible('datos-globales.ue.esencial.especialistas', {
          cifra: millones(cifra.valor),
          anio: meta.anio,
          meta: millones(meta.valor),
        }),
        grafico: comparacion(filas, Math.max(cifra.valor, meta.valor) / MILES_POR_MILLON),
      },
      capitulos,
    ),
  ];
}

/**
 * Las cuatro cifras clave de la UE, o ninguna si el archivo no trae la UE-27.
 * @param {DatosGlobales} datos @param {string[]} [capitulos] @returns {HTMLLIElement[]}
 */
export function clavesDeLaUe(datos, capitulos) {
  if (!territorioPorCodigo(datos, CODIGO_DE_LA_UE)) {
    return [];
  }
  return [
    ...empresas(datos, capitulos),
    ...personas(datos, capitulos),
    ...capacidades(datos, capitulos),
    ...especialistas(datos, capitulos),
  ];
}
