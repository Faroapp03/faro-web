/**
 * Lecturas privadas de trabajos del panel. Fuentes conserva la observación anterior durante una actualización.
 * Ofertas ocultas pagina únicamente la observación del trabajo vigente.
 */
import { leerConsultaCatalogoPrivado } from '../../administracion/catalogo-privado.js';
import { leerObservacionDatosTrabajo, MAX_OBSERVACION_DATOS_BYTES } from '../../administracion/datos-trabajo.ts';
import { type AlmacenTrabajosActualizacion, exigirTrabajo, objetoTrabajo } from '../../administracion/trabajos.ts';
import type { ObservacionDelPanel } from './datos-trabajo-sqlite.ts';

export const RUTA_DATOS_PANEL = '/trabajos/datos-panel';
export const RUTA_OFERTAS_OCULTAS = '/trabajos/ofertas-ocultas';
/** La observación más el sobre que la acompaña con su marca. */
export const MAX_RESPUESTA_DATOS_PANEL_DURABLE =
  MAX_OBSERVACION_DATOS_BYTES + JSON.stringify({ observacion: null, deLaActualizacionAnterior: false }).length;

export interface AlmacenDatosDelPanel {
  leerDatosDelPanel(): Promise<ObservacionDelPanel | null>;
}
type AlmacenLectura = AlmacenTrabajosActualizacion & AlmacenDatosDelPanel;
const LECTURAS_SIN_CUERPO = new Map<string, (almacen: AlmacenLectura) => Promise<unknown>>([
  ['/trabajos/privado', (almacen) => almacen.leerTrabajoPrivado()],
  ['/trabajos/datos', (almacen) => almacen.leerDatosDelUltimoTrabajo()],
  [RUTA_DATOS_PANEL, async (almacen) => estadoParaFuentes(await almacen.leerDatosDelPanel())],
]);
export function lecturaDelPanelDurable(almacen: AlmacenLectura, ruta: string, cuerpo: unknown) {
  if (ruta === RUTA_OFERTAS_OCULTAS) {
    const consulta = leerConsultaCatalogoPrivado(cuerpo);
    return () => almacen.leerPaginaOfertas(consulta);
  }
  const lectura = LECTURAS_SIN_CUERPO.get(ruta);
  if (lectura) {
    objetoTrabajo(cuerpo, '');
    return () => lectura(almacen);
  }
  return undefined;
}
/**
 * Fuentes solo usa el estado y la marca. Se conserva el sobre v1 admitido por las dos versiones del cliente privado.
 * La observación completa, ya validada por el almacén, sigue disponible para «Ofertas ocultas».
 */
export function estadoParaFuentes(panel: ObservacionDelPanel | null): ObservacionDelPanel | null {
  if (panel === null || panel.observacion.version === 1) {
    return panel;
  }
  const { recibo, huellaRecibo, datos } = panel.observacion;
  return {
    observacion: { version: 1, recibo, huellaRecibo, datos },
    deLaActualizacionAnterior: panel.deLaActualizacionAnterior,
  };
}
/** La respuesta del objeto durable, con la observación y la marca comprobadas; null si aún no hay ninguna. */
export function leerDatosDelPanelDurable(entrada: unknown): ObservacionDelPanel | null {
  if (entrada === null) {
    return null;
  }
  const o = objetoTrabajo(entrada, 'deLaActualizacionAnterior,observacion');
  exigirTrabajo(typeof o.deLaActualizacionAnterior === 'boolean');
  return {
    observacion: leerObservacionDatosTrabajo(o.observacion),
    deLaActualizacionAnterior: o.deLaActualizacionAnterior,
  };
}
