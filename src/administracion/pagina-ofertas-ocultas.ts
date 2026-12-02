/** La autoridad proyecta el recibo admitido. El panel solo recibe la página y el último intento de sus fuentes. */
import {
  type leerConsultaCatalogoPrivado,
  leerPaginaCatalogoPrivado,
  paginarCatalogoPrivado,
} from './catalogo-privado.js';
import type { ObservacionDatosTrabajo } from './datos-trabajo.ts';
import { exigirTrabajo, instanteRecibo, objetoTrabajo } from './estado-trabajos.js';
import { id, instante, opcional } from './lectura-estricta.js';

export type ConsultaOfertas = ReturnType<typeof leerConsultaCatalogoPrivado>;
export type LeerPaginaOfertas = (consulta: ConsultaOfertas) => Promise<ReturnType<typeof proyectarPaginaOfertas>>;

export function proyectarPaginaOfertas(observacion: ObservacionDatosTrabajo | null, consulta: ConsultaOfertas) {
  const catalogo = observacion?.catalogo ?? null;
  if (consulta.revision !== null && consulta.revision !== catalogo?.revision) {
    return null;
  }
  const ofertasOcultas = paginarCatalogoPrivado(catalogo, consulta);
  const fuentes = new Set(ofertasOcultas.catalogo?.unidades.map((u) => u.fuenteId));
  const intentosFuentes =
    observacion?.datos.modulos
      .filter((m) => fuentes.has(m.id))
      .map(({ id, ultimoIntento, veredicto }) => ({ id, ultimoIntento, veredicto })) ?? [];
  return { ofertasOcultas, reciboTerminadoEn: observacion?.recibo.terminadoEn ?? null, intentosFuentes };
}

/** Vincula la respuesta de transporte a su petición, sin admitir claves privadas ni intentos de otras fuentes. */
export function leerPaginaOfertas(
  entrada: unknown,
  consulta: ConsultaOfertas,
): ReturnType<typeof proyectarPaginaOfertas> {
  if (entrada === null) {
    exigirTrabajo(consulta.revision !== null);
    return null;
  }
  const o = objetoTrabajo(entrada, 'intentosFuentes,ofertasOcultas,reciboTerminadoEn');
  const ofertasOcultas = leerPaginaCatalogoPrivado(o.ofertasOcultas);
  const c = ofertasOcultas.catalogo;
  exigirTrabajo(consulta.revision === null || consulta.revision === c?.revision);
  exigirTrabajo(c === null || (c.tipo === consulta.tipo && c.pagina === consulta.pagina));
  if (c) {
    const referenciasUsadas = new Set(c.unidades.flatMap((u) => u.referencias));
    exigirTrabajo(referenciasUsadas.size === c.referencias.length);
  }
  const fin = o.reciboTerminadoEn;
  exigirTrabajo(fin === null || typeof fin === 'string');
  exigirTrabajo(c === null || fin !== null);
  if (fin !== null) {
    instanteRecibo(fin);
  }
  const fuentes = new Set(c?.unidades.map((u) => u.fuenteId));
  exigirTrabajo(Array.isArray(o.intentosFuentes) && o.intentosFuentes.length <= fuentes.size);
  const intentosFuentes = o.intentosFuentes.map((v) => {
    const fila = objetoTrabajo(v, 'id,ultimoIntento,veredicto');
    const fuente = id(fila.id);
    exigirTrabajo(fuentes.delete(fuente));
    const ultimoIntento = opcional(fila.ultimoIntento, instante);
    exigirTrabajo(ultimoIntento === null || (fin !== null && ultimoIntento <= fin));
    const veredicto = fila.veredicto;
    exigirTrabajo(veredicto === 'verde' || veredicto === 'ámbar' || veredicto === 'rojo' || veredicto === null);
    exigirTrabajo((veredicto === null) === (ultimoIntento === null));
    return { id: fuente, ultimoIntento, veredicto } as const;
  });
  return { ofertasOcultas, reciboTerminadoEn: fin, intentosFuentes };
}
