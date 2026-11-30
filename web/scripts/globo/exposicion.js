// La tarjeta «Exposición a la IA generativa (calculada)» de la ficha de «El mundo» (datos.js, bloque «exposicion»):
// de cada 100 personas ocupadas, cuántas trabajan en ocupaciones con exposición alta según el índice de la OIT, con su
// intervalo de confianza del 95 %; si una parte del empleo no se puede asignar con exactitud, la cifra no se da y se
// dicen sus cotas («entre X y Y») y esa parte. Debajo, la de alguna exposición, igual, y la nota de que es exposición
// de las ocupaciones, no uso ni predicción. Las cifras con decimales (intervalo, cotas) van con uno, como en la página.

import { numeroEscrito, porcentajeEscrito } from '../datos-globales/cifras.js';
import { barrasConEscala } from '../datos-globales/clasificacion.js';
import { conTexto } from '../datos-globales/ficha.js';
import { crear } from '../dom.js';
import { traducible } from '../textos.js';

/**
 * @import { BloqueExposicion, Calculada } from './datos.js'
 * @import { Parte } from '../textos.js'
 */

const ESCALA_PORCENTUAL = 100;

/** Una cifra con un decimal: «4,8». @param {number} valor */
function conUnDecimal(valor) {
  return numeroEscrito(valor, 1);
}

/**
 * La cifra grande (adorno: la frase ya la dice) y la frase de una exposición, con su cifra o con sus cotas.
 * @param {Calculada} calculada @param {'alta' | 'alguna'} grado
 * @returns {{ frase: Parte, detalle: Parte }}
 */
function frasesDe({ cifra }, grado) {
  const anio = String(cifra.anio);
  const { desde, hasta } = cifra.intervalo;
  if (cifra.valor !== null) {
    return {
      frase: traducible(`globo.ficha.exposicion.${grado}`, { n: numeroEscrito(cifra.valor, 0), anio }),
      detalle: traducible('globo.ficha.exposicion.intervalo', {
        desde: conUnDecimal(desde),
        hasta: conUnDecimal(hasta),
      }),
    };
  }
  const cotas = /** @type {import('../datos-globales/calculados.js').Cotas} */ (cifra.cotas);
  const [inferior, superior] = [conUnDecimal(cotas.inferior), conUnDecimal(cotas.superior)];
  return {
    frase: traducible(`globo.ficha.exposicion.${grado}.cotas`, { inferior, superior, anio }),
    detalle: traducible('globo.ficha.exposicion.sin-correspondencia', {
      parte: conUnDecimal(cotas.parte_sin_correspondencia),
    }),
  };
}

/**
 * Una banda marca el intervalo publicado. Solo se dibuja un punto cuando la OIT da una estimación.
 * @param {Calculada} dato @param {'alta'|'alguna'} grado
 */
function filaDeExposicion({ cifra }, grado) {
  const cotas = cifra.valor === null ? cifra.cotas : null;
  const inferior = cotas?.inferior ?? cifra.intervalo.desde;
  const superior = cotas?.superior ?? cifra.intervalo.hasta;
  const medida =
    cifra.valor === null ? `${numeroEscrito(inferior)}–${porcentajeEscrito(superior)}` : porcentajeEscrito(cifra.valor);
  const banda = crear('span', { className: 'globo-intervalo-banda' });
  banda.style.setProperty('--desde', `${inferior}%`);
  banda.style.setProperty('--amplitud', `${superior - inferior}%`);
  const pista = crear('span', { className: 'globo-intervalo-pista' }, banda);
  pista.setAttribute('aria-hidden', 'true');
  if (cifra.valor !== null) {
    const punto = crear('span', { className: 'globo-intervalo-punto' });
    punto.style.setProperty('--valor', `${cifra.valor}%`);
    pista.append(punto);
  }
  return crear(
    'li',
    { className: 'globo-intervalo' },
    conTexto('span', {}, traducible(`globo.ficha.exposicion.nombre.${grado}`)),
    crear('strong', { textContent: medida }),
    pista,
    conTexto(
      'small',
      {},
      traducible(cotas ? 'globo.ficha.exposicion.cotas-rotulo' : 'globo.ficha.exposicion.ic-rotulo', {
        desde: numeroEscrito(inferior),
        hasta: porcentajeEscrito(superior),
      }),
    ),
  );
}

/** La figura de exposición, con las cotas o el intervalo que corresponde a cada cifra.
 * @param {BloqueExposicion} bloque
 */
export function contenidoDeLaExposicion({ indicador, alta, alguna }) {
  const filas = crear('ul', { className: 'dg-comparacion-barras' }, filaDeExposicion(alta, 'alta'));
  const principal = frasesDe(alta, 'alta');
  const notas = [];
  if (alta.cifra.valor === null) {
    notas.push(principal.detalle);
  }
  if (alguna) {
    filas.append(filaDeExposicion(alguna, 'alguna'));
    const parte = alguna.cifra.cotas?.parte_sin_correspondencia;
    if (alguna.cifra.valor === null && parte !== alta.cifra.cotas?.parte_sin_correspondencia) {
      notas.push(frasesDe(alguna, 'alguna').detalle);
    }
  }
  return {
    titulo: traducible('globo.ficha.exposicion.grafico'),
    anio: traducible('globo.ficha.anio-grafico', { anio: String(alta.cifra.anio) }),
    nodo: barrasConEscala(filas, ESCALA_PORCENTUAL, 'porcentaje'),
    frase: principal.frase,
    fuente: indicador.tabla ? `${indicador.fuente} (${indicador.tabla})` : indicador.fuente,
    notas: [...notas, traducible('globo.ficha.exposicion.nota')],
  };
}
