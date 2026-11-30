// Cinco tarjetas complementan las cuatro parejas originales de «Lo esencial».
import { crear } from '../dom.js';
import { traducible } from '../textos.js';
import { CODIGO_PROPIO, cifraDelAnio, INDICADORES as ID, serieComparable } from './capitulos.js';
import { numeroEscrito } from './cifras.js';
import { filaDeComparacion } from './clasificacion.js';
import { cifraDelBloque } from './datos.js';
import { conTexto } from './ficha.js';
import { encuestaDeCataluna } from './opinion.js';
import { barrasRegionales } from './region.js';
import { anilloConCifra, tarjetaDeInforme } from './tarjetas-informe.js';

/** @import { DatosGlobales } from './datos.js' */
/** @import { ResumenCursos } from './cursos.js' */
/** @import { Parte } from '../textos.js' */

/** @param {string} clave @param {HTMLElement} visual @param {Parte} significado @param {Parte} fuente */
function tarjeta(clave, visual, significado, fuente) {
  return crear(
    'li',
    {},
    tarjetaDeInforme({
      clave,
      capitulo: clave,
      titulo: traducible(`datos-globales.ejecutivo.${clave}.titulo`),
      visual,
      significado,
      fuente,
    }),
  );
}

/** @param {DatosGlobales} datos @param {'ocupacion' | 'opinion'} clave */
function tarjetaConAnillo(datos, clave) {
  const encuesta = encuestaDeCataluna(datos);
  const dato =
    clave === 'ocupacion'
      ? serieComparable(datos, CODIGO_PROPIO, ID.ticCataluna).at(-1)
      : encuesta && cifraDelBloque(datos, encuesta, CODIGO_PROPIO);
  const fuente = clave === 'ocupacion' ? 'Idescat' : 'Centre d’Estudis d’Opinió';
  return tarjeta(
    clave,
    anilloConCifra(dato?.valor ?? null, traducible('datos-globales.esencial.de-cada-cien')),
    dato
      ? traducible(`datos-globales.ejecutivo.${clave}.frase`, { cifra: numeroEscrito(dato.valor, 0) })
      : traducible('datos-globales.ejecutivo.sin-dato'),
    traducible('datos-globales.fuente', { fuente }),
  );
}

/** @param {DatosGlobales} datos @param {'formacion' | 'dentro'} clave */
function tarjetaConBarras(datos, clave) {
  const grupo = clave === 'formacion' ? 'formacion' : 'establecimientos';
  const desglose = barrasRegionales(datos, grupo);
  const visual = crear('div', { className: 'dg-ampliacion-visual' });
  let significado = traducible('datos-globales.ejecutivo.sin-dato');
  if (desglose) {
    visual.append(desglose.barras);
    significado = traducible(`datos-globales.region.${grupo}.base`, { anio: desglose.anio });
    const total = clave === 'formacion' ? cifraDelAnio(datos, CODIGO_PROPIO, ID.formacion, desglose.anio) : null;
    if (total !== null) {
      significado = traducible('datos-globales.ejecutivo.formacion.frase', { cifra: numeroEscrito(total) });
    }
  } else {
    visual.append(conTexto('p', {}, traducible('datos-globales.anual.sin-dato')));
  }
  const fuente =
    desglose?.fuente ?? traducible('datos-globales.fuente', { fuente: clave === 'formacion' ? 'Eurostat' : 'Idescat' });
  return tarjeta(clave, visual, significado, fuente);
}

/** @param {ResumenCursos | null} cursos */
function tarjetaDeCursos(cursos) {
  const cifra = crear('p', {
    className: 'dg-esencial-cifra',
    textContent: cursos ? numeroEscrito(cursos.total, 0) : '—',
  });
  const visual = crear('div', { className: 'dg-ampliacion-visual' }, cifra);
  if (cursos) {
    cifra.append(' ', conTexto('small', {}, traducible('datos-globales.ejecutivo.unidad.cursos')));
    const enLinea = cursos.modalidades.find(([id]) => id === 'en-linea')?.[1] ?? 0;
    const fila = filaDeComparacion(traducible('catalogo.modalidad.en-linea'), enLinea, String, cursos.total || 1);
    visual.append(crear('ul', { className: 'dg-comparacion-barras' }, fila));
  }
  return tarjeta(
    'cursos',
    visual,
    traducible(cursos ? 'datos-globales.ejecutivo.cursos.frase' : 'datos-globales.cursos.sin-edicion'),
    traducible('datos-globales.fuente', { fuente: 'FARO' }),
  );
}

/** @param {DatosGlobales} datos @param {ResumenCursos | null} cursos @param {string[]} ids */
export function tarjetasAdicionales(datos, cursos, ids) {
  const tarjetas = [];
  for (const id of ids) {
    if (id === 'ocupacion' || id === 'opinion') {
      tarjetas.push(tarjetaConAnillo(datos, id));
    } else if (id === 'formacion' || id === 'dentro') {
      tarjetas.push(tarjetaConBarras(datos, id));
    } else if (id === 'cursos') {
      tarjetas.push(tarjetaDeCursos(cursos));
    }
  }
  return tarjetas;
}
