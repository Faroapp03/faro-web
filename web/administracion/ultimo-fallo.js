/** Explicación compartida por Inicio y el detalle del trabajo, con los nombres públicos del catálogo. */
import { texto } from '../scripts/textos.js';

/** @typedef {import('./estado-datos.js').EstadoDatosPanel} EstadoDatosPanel */
const PASOS_NOMBRADOS = Object.freeze([
  'paquete',
  'exportar',
  'componer-catalogo',
  'incorporar-globales',
  'preparar-globales',
  'preparar-biblioteca',
  'preparar-informe',
  'cotejar-web',
  'comprobar-datos',
  'sustituir',
]);

/** @param {string|null} paso @param {EstadoDatosPanel|null} datos */
function pasoEnPalabras(paso, datos) {
  if (paso === null) {
    return null;
  }
  if (PASOS_NOMBRADOS.includes(paso)) {
    return texto(`panel.inicio.trabajo.paso.${paso}`);
  }
  if (!datos) {
    return null;
  }
  const nombre =
    'catalogoFuentes' in datos
      ? datos.catalogoFuentes.find((fuente) => fuente.id === paso)?.nombre
      : datos.fuentes.find((fuente) => fuente.id === paso)?.id;
  return nombre ? texto('panel.inicio.trabajo.paso.fuente', { fuente: nombre }) : null;
}

/** @param {import('./estado-trabajos.js').UltimoFallo} fallo @param {EstadoDatosPanel|null} datos */
export function explicarUltimoFallo(fallo, datos) {
  const causa = texto(`panel.inicio.trabajo.causa.${fallo.causa}`);
  const paso = pasoEnPalabras(fallo.paso, datos);
  return paso
    ? texto('panel.inicio.trabajo.no-termino', { causa, paso })
    : texto('panel.inicio.trabajo.no-termino-sin-paso', { causa });
}
