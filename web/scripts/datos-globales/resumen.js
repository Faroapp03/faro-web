// «Lo esencial» de Cataluña: cuatro indicadores del mismo año, con los territorios ordenados y la UE como referencia.
import { traducible } from '../textos.js';
import { CODIGO_PROPIO, INDICADORES as ID } from './capitulos.js';
import { numeroEscrito, porcentajeEscrito, resta } from './cifras.js';
import { comparacionDeTerritorios } from './clasificacion.js';
import { anioDeLaComparacion, cifraDelAnio, entero } from './comparacion.js';
import { anilloConCifra, parejaDeInforme, tarjetaDeInforme } from './tarjetas-informe.js';

/**
 * @import { DatosGlobales } from './datos.js'
 * @import { Parte } from '../textos.js'
 */

/** @param {{clave: string, capitulo: string, magnitud: number, unidad: Parte, significado: Parte,
 * grafico: HTMLElement, fuente: Parte}} indicador */
function parejaEsencial({ clave, capitulo, magnitud, unidad, significado, grafico, fuente }) {
  const titulo = traducible(`datos-globales.esencial.${clave}.nombre`);
  const principal = tarjetaDeInforme({
    clave,
    capitulo,
    titulo,
    visual: anilloConCifra(magnitud, unidad),
    significado,
  });
  return parejaDeInforme(principal, {
    clave,
    grafico,
    fuente,
  });
}

/**
 * Una tarjeta de un porcentaje de Cataluña: su cifra, la población de referencia y la comparación.
 * @param {DatosGlobales} datos
 * @param {{ id: string, clave: string, pie: string }} tarjeta
 * @returns {HTMLLIElement[]}
 */
function tarjetaDePorcentaje(datos, { id, clave, pie }) {
  const anio = anioDeLaComparacion(datos, id);
  if (anio === null) {
    return [];
  }
  const leer = (/** @type {string} */ codigo) => cifraDelAnio(datos, codigo, id, anio);
  const propia = leer(CODIGO_PROPIO);
  if (propia === null) {
    return [];
  }
  return [
    parejaEsencial({
      clave,
      capitulo: clave === 'trabajo' ? 'cuadro' : clave,
      magnitud: propia,
      unidad: traducible('datos-globales.esencial.de-cada-cien'),
      significado: traducible(`datos-globales.esencial.${clave}`, { cifra: entero(propia) }),
      grafico: comparacionDeTerritorios(datos, leer, porcentajeEscrito),
      fuente: traducible(pie),
    }),
  ];
}

/**
 * La tarjeta de mujeres y hombres: la diferencia en puntos de Cataluña, explicada, y la magnitud de la brecha en cada territorio. @param {DatosGlobales} datos @returns {HTMLLIElement[]}
 */
function tarjetaDeGenero(datos) {
  const anio = anioDeLaComparacion(datos, ID.mujeres);
  if (anio === null || anio !== anioDeLaComparacion(datos, ID.hombres)) {
    return [];
  }
  const m = cifraDelAnio(datos, CODIGO_PROPIO, ID.mujeres, anio);
  const h = cifraDelAnio(datos, CODIGO_PROPIO, ID.hombres, anio);
  if (m === null || h === null) {
    return [];
  }
  const brecha = (/** @type {string} */ codigo) => {
    const mujeres = cifraDelAnio(datos, codigo, ID.mujeres, anio);
    const hombres = cifraDelAnio(datos, codigo, ID.hombres, anio);
    return mujeres === null || hombres === null ? null : Math.abs(resta(hombres, mujeres));
  };
  const diferencia = Math.abs(resta(h, m));
  const significado = traducible('datos-globales.esencial.genero', {
    hombres: porcentajeEscrito(h),
    mujeres: porcentajeEscrito(m),
  });
  return [
    parejaEsencial({
      clave: 'genero',
      capitulo: 'genero',
      magnitud: diferencia,
      unidad: traducible('datos-globales.esencial.genero.unidad'),
      significado,
      grafico: comparacionDeTerritorios(datos, brecha, (valor) =>
        traducible('datos-globales.puntos', { puntos: numeroEscrito(valor) }),
      ),
      fuente: traducible('datos-globales.esencial.fuente.idescat'),
    }),
  ];
}

/**
 * Las cuatro cifras clave de «Lo esencial», como elementos de su lista; las que no tienen sus cifras, fuera.
 * @param {DatosGlobales} datos @returns {HTMLLIElement[]}
 */
export function clavesDeLoEsencial(datos) {
  return [
    ...tarjetaDePorcentaje(datos, {
      id: ID.empresas,
      clave: 'empresas',
      pie: 'datos-globales.esencial.fuente.eurostat',
    }),
    ...tarjetaDePorcentaje(datos, {
      id: ID.personas,
      clave: 'personas',
      pie: 'datos-globales.esencial.fuente.idescat',
    }),
    ...tarjetaDePorcentaje(datos, {
      id: ID.personasTrabajo,
      clave: 'trabajo',
      pie: 'datos-globales.esencial.fuente.idescat',
    }),
    ...tarjetaDeGenero(datos),
  ];
}
