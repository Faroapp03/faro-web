// Desgloses de Cataluña a partir de los indicadores del archivo publicado.
import { crear } from '../dom.js';
import { traducible } from '../textos.js';
import { CODIGO_PROPIO, INDICADORES as ID, serieComparable } from './capitulos.js';
import { filaDeComparacion } from './clasificacion.js';
import { conTexto } from './ficha.js';

/** @import { DatosGlobales } from './datos.js' */

const GRUPOS = /** @type {const} */ ({
  tic: [[ID.ticCataluna, 'datos-globales.region.tic.personal']],
  barreras: [
    [ID.noSabe, 'datos-globales.region.total'],
    [ID.noSabeManual, 'datos-globales.ocupacion.manual'],
    [ID.noSabeNoManual, 'datos-globales.ocupacion.no-manual'],
  ],
  formacion: [
    [ID.formacionMujeres, 'datos-globales.genero.mujeres'],
    [ID.formacionHombres, 'datos-globales.genero.hombres'],
  ],
  establecimientos: [
    [ID.establecimientos, 'datos-globales.region.alguna-ia'],
    [ID.establecimientosGenerativa, 'datos-globales.region.ia-generativa'],
  ],
});

/** Las filas de cada figura usan una misma edición; un grupo sin cifra no se sustituye por un dato de otro año.
 * @param {DatosGlobales} datos @param {keyof typeof GRUPOS} grupo
 */
export function barrasRegionales(datos, grupo) {
  const series = GRUPOS[grupo].map(([id, clave]) => ({
    clave,
    fuente: datos.indicadores.find((indicador) => indicador.id === id)?.fuente,
    valores: serieComparable(datos, CODIGO_PROPIO, id),
  }));
  const anios = series.flatMap(({ valores }) => valores.map(({ anio }) => anio));
  if (!anios.length) {
    return null;
  }
  const anio = Math.max(...anios);
  const fuentes = new Set();
  const filas = series.map(({ clave, valores, fuente }) => {
    const dato = valores.find((valor) => valor.anio === anio);
    if (dato && fuente) {
      fuentes.add(fuente);
    }
    return filaDeComparacion(traducible(clave), dato?.valor ?? null);
  });
  return {
    anio,
    barras: crear('ul', { className: 'dg-comparacion-barras' }, ...filas),
    fuente: traducible('datos-globales.fuente', { fuente: [...fuentes].join(', ') }),
  };
}

/** @param {DatosGlobales} datos @param {keyof typeof GRUPOS} grupo @returns {HTMLElement[]} */
export function desgloseRegional(datos, grupo) {
  const desglose = barrasRegionales(datos, grupo);
  if (!desglose) {
    return [];
  }
  const { anio, barras, fuente } = desglose;
  const id = `dg-desglose-${grupo}`;
  const figura = crear(
    'figure',
    { className: 'dg-figura dg-desglose' },
    conTexto('h3', { id, className: 'dg-figura-titulo' }, traducible(`datos-globales.region.${grupo}.titulo`)),
    conTexto('p', { className: 'dg-figura-sub' }, traducible(`datos-globales.region.${grupo}.base`, { anio })),
    barras,
    conTexto('figcaption', { className: 'dg-figura-pie' }, fuente),
  );
  figura.setAttribute('aria-labelledby', id);
  return [figura];
}
