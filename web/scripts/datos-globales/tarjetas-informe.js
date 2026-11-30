import { crear } from '../dom.js';
import { numeroEscrito } from './cifras.js';
import { s as crearSvg } from './dibujo.js';
import { conTexto } from './ficha.js';

/** @import { Parte } from '../textos.js' */

/** Anillo sobre una escala de 0 a 100. El texto central da la unidad del indicador.
 * @param {number} magnitud
 */
function anillo(magnitud) {
  const svg = crearSvg('svg', { viewBox: '0 0 80 80', 'aria-hidden': 'true', focusable: 'false' });
  const circulo = { cx: 40, cy: 40, r: 34 };
  svg.append(
    crearSvg('circle', circulo),
    crearSvg('circle', {
      ...circulo,
      class: 'dg-anillo-valor',
      pathLength: 100,
      'stroke-dasharray': `${magnitud} 100`,
      transform: 'rotate(-90 40 40)',
    }),
  );
  return svg;
}

/** @param {number | null} magnitud @param {Parte} unidad */
export function anilloConCifra(magnitud, unidad) {
  if (magnitud === null) {
    return crear('p', { className: 'dg-ampliacion-visual dg-esencial-cifra', textContent: '—' });
  }
  const valor = crear(
    'p',
    { className: 'dg-esencial-cifra' },
    numeroEscrito(magnitud),
    ' ',
    conTexto('small', {}, unidad),
  );
  return crear('div', { className: 'dg-esencial-anillo' }, anillo(magnitud), valor);
}

/** La tarjeta del informe presenta el gráfico, su explicación y la fuente. El título enlaza al capítulo.
 * @param {{clave: string, capitulo: string | undefined, titulo: Parte, visual: HTMLElement, significado: Parte, fuente?: Parte, anio?: number}} partes
 */
export function tarjetaDeInforme({ clave, capitulo, titulo, visual, significado, fuente, anio }) {
  const id = `dg-esencial-${clave}`;
  const encabezado = capitulo
    ? conTexto('a', { className: 'dg-esencial-enlace' }, titulo)
    : conTexto('span', {}, titulo);
  if (capitulo) {
    encabezado.setAttribute('href', `#dg-${capitulo}-titulo`);
    encabezado.dataset.dgSalto = '';
  }
  const tarjeta = crear(
    'article',
    { className: 'dg-esencial-tarjeta dg-esencial-indicador' },
    crear('h3', { id, className: 'dg-esencial-tema' }, encabezado),
    visual,
    conTexto('p', { className: 'dg-esencial-significado' }, significado),
  );
  if (fuente !== undefined) {
    const pie = crear('p', { className: 'dg-esencial-pie' }, conTexto('span', {}, fuente));
    if (anio !== undefined) {
      const fecha = crear('time', { textContent: String(anio) });
      fecha.setAttribute('datetime', String(anio));
      pie.append(' · ', fecha);
    }
    tarjeta.append(pie);
  }
  tarjeta.setAttribute('aria-labelledby', id);
  return tarjeta;
}

/** Una pareja de indicador y comparación, con su fuente común al pie cuando se facilita.
 * @param {HTMLElement} principal @param {{clave: string, titulo?: Parte, grafico: HTMLElement, fuente?: Parte}} comparacion
 */
export function parejaDeInforme(principal, { clave, titulo, grafico, fuente }) {
  const id = `dg-esencial-${clave}-territorios`;
  const comparativa = crear('article', { id, className: 'dg-esencial-tarjeta dg-esencial-territorios' });
  if (titulo !== undefined) {
    const idTitulo = `${id}-titulo`;
    comparativa.append(conTexto('h4', { id: idTitulo, className: 'dg-esencial-comparacion' }, titulo));
    comparativa.setAttribute('aria-labelledby', idTitulo);
  } else {
    comparativa.setAttribute('aria-labelledby', `dg-esencial-${clave}`);
  }
  comparativa.append(grafico);
  if (fuente !== undefined) {
    const idFuente = `${id}-fuente`;
    comparativa.append(conTexto('p', { id: idFuente, className: 'dg-esencial-pie' }, fuente));
    principal.setAttribute('aria-describedby', idFuente);
    comparativa.setAttribute('aria-describedby', idFuente);
  }
  return crear('li', { className: 'dg-esencial-par' }, principal, comparativa);
}
