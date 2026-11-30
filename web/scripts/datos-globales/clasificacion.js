// Clasificaciones del dossier con los territorios ordenados y la media europea al pie.
import { crear } from '../dom.js';
import { traducible } from '../textos.js';
import { CODIGO_DE_LA_UE, cifraDelAnio, INDICADORES, ORDEN_DE_LOS_TERRITORIOS } from './capitulos.js';
import { porcentajeEscrito } from './cifras.js';
import { filasAnuales, nombreCorto, nombreLargo } from './comparacion.js';
import { tablaAnual } from './dibujo.js';
import { conTexto } from './ficha.js';
import { figuraDeTabla } from './seccion.js';

/** @import { Parte } from '../textos.js' */
/** @import { Serie } from './dibujo.js' */
/** @import { DatosGlobales } from './datos.js' */

const CIEN_POR_CIENTO = 100;

/**
 * Una fila de barras del informe. Una observación ausente se anuncia en lugar de dibujar un cero.
 * @param {Parte} etiqueta @param {number | null} valor @param {(cifra: number) => Parte} [escribir] @param {number} [maximo]
 */
export function filaDeComparacion(etiqueta, valor, escribir = porcentajeEscrito, maximo = 100) {
  const fila = crear('li', { className: 'dg-comparacion-fila' }, conTexto('span', {}, etiqueta));
  if (valor === null) {
    fila.append(conTexto('small', {}, traducible('datos-globales.anual.sin-dato')));
    return fila;
  }
  const relleno = crear('span', { className: 'ib-barra-tramo' });
  relleno.style.setProperty('--ancho', `${Math.max(0, Math.min(1, valor / maximo)) * CIEN_POR_CIENTO}%`);
  const barra = crear('span', { className: 'ib-carta-pista' }, relleno);
  barra.setAttribute('aria-hidden', 'true');
  fila.append(conTexto('strong', {}, escribir(valor)), barra);
  return fila;
}

/** La escala se lee junto a las barras tanto en móvil como en escritorio.
 * @param {HTMLElement} lista @param {number} maximo @param {'porcentaje'|'puntos'|'millones'} unidad
 */
export function barrasConEscala(lista, maximo, unidad) {
  const leyenda = conTexto(
    'p',
    { className: 'dg-barras-escala' },
    traducible(`datos-globales.escala.${unidad}`, { maximo }),
  );
  return crear('div', { className: 'dg-barras-con-escala' }, leyenda, lista);
}

/** Ordena los cinco territorios y presenta la UE como referencia al final.
 * @param {DatosGlobales} datos @param {(codigo: string) => number | null} leer
 * @param {(cifra: number) => Parte} escribir @param {{ maximo?: number, nombre?: typeof nombreLargo }} [opciones]
 */
export function comparacionDeTerritorios(datos, leer, escribir, { maximo = 100, nombre = nombreLargo } = {}) {
  const filas = ORDEN_DE_LOS_TERRITORIOS.map((codigo) => ({ codigo, valor: leer(codigo) }));
  filas.sort((a, b) => (b.valor ?? -1) - (a.valor ?? -1));
  filas.push({ codigo: CODIGO_DE_LA_UE, valor: leer(CODIGO_DE_LA_UE) });
  return crear(
    'ul',
    { className: 'dg-comparacion-barras' },
    ...filas.map(({ codigo, valor }) => {
      const etiqueta = codigo === CODIGO_DE_LA_UE ? nombreLargo(datos, codigo) : nombre(datos, codigo);
      const fila = filaDeComparacion(etiqueta, valor, escribir, maximo);
      fila.dataset.territorio = codigo;
      return fila;
    }),
  );
}

/**
 * Una tarjeta por cada año comparable del indicador de empresas, todas con la misma escala.
 * @param {DatosGlobales} datos @param {number[]} anios @param {number} maximo
 */
export function clasificacionAnualDeEmpresas(datos, anios, maximo) {
  const id = 'dg-empresas-anual';
  const tarjetas = anios.map((anio) => {
    const titulo = `dg-empresas-anio-${anio}`;
    const barras = comparacionDeTerritorios(
      datos,
      (codigo) => cifraDelAnio(datos, codigo, INDICADORES.empresas, anio),
      porcentajeEscrito,
      { maximo, nombre: nombreCorto },
    );
    const tarjeta = crear(
      'article',
      { className: 'dg-clasificacion-anio' },
      crear('h4', { id: titulo, textContent: String(anio) }),
      barras,
    );
    tarjeta.setAttribute('aria-labelledby', titulo);
    return tarjeta;
  });
  const figura = crear(
    'figure',
    { id, className: 'dg-figura dg-clasificacion-anual' },
    conTexto(
      'h3',
      { id: `${id}-titulo`, className: 'dg-figura-titulo' },
      traducible('datos-globales.empresas.anual.titulo'),
    ),
    conTexto('p', { className: 'dg-figura-sub' }, traducible('datos-globales.empresas.anual.sub', { maximo })),
    crear('div', { className: 'dg-clasificacion-anios' }, ...tarjetas),
    conTexto('figcaption', { className: 'dg-figura-pie' }, traducible('datos-globales.esencial.fuente.eurostat')),
  );
  figura.setAttribute('aria-labelledby', `${id}-titulo`);
  return figura;
}

/** La tabla de formación mantiene el orden de los territorios durante toda la serie.
 * @param {DatosGlobales} datos @param {(Serie & { codigo: string })[]} series @param {number[]} anios @param {number} maximo
 */
export function tablaAnualDeFormacion(datos, series, anios, maximo) {
  return figuraDeTabla({
    titulo: traducible('datos-globales.anual.titulo'),
    sub: traducible('datos-globales.formacion.anual.sub', { maximo }),
    tabla: tablaAnual({
      id: 'dg-formacion-anual',
      leyenda: traducible('datos-globales.formacion.anual.leyenda'),
      territorio: traducible('datos-globales.anual.territorio'),
      filas: filasAnuales(datos, series),
      anios,
      maximo,
      sinDato: traducible('datos-globales.anual.sin-dato'),
    }),
    notas: series.some(({ puntos }) => puntos.length < anios.length) ? [traducible('datos-globales.anual.nota')] : [],
  });
}
