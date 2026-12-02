/** Cliente del protocolo privado durable para la reserva y fases de dos ranuras. */
import { leerSolicitudActivacion, type SolicitudActivacion } from '../../administracion/activacion.ts';
import type { IdentidadEjecucionGitHub } from '../../administracion/oidc-github.ts';
import { leerReferenciaTrabajo, objetoTrabajo, type ReferenciaTrabajo } from '../../administracion/trabajos.ts';
import { leerReservaActivacionDurable } from './activacion-durable.ts';
import type { EnviarDurable } from './programacion-almacen.ts';
import { leerPasoIntermedio, leerProgresoRanuras } from './progreso-ranuras-sqlite.ts';
import { esComprobacionSinCambio, leerAnclaRanuras, leerComprobacionSinCambio } from './reserva-ranuras-sqlite.ts';
import { leerIdentidadTrabajoDurable } from './trabajos-durable.ts';

export function reservarRanurasDurable(
  enviar: EnviarDurable,
  solicitud: SolicitudActivacion,
  identidad: IdentidadEjecucionGitHub,
  ancla: unknown,
) {
  const comprobada = leerSolicitudActivacion(solicitud);
  if (esComprobacionSinCambio(ancla)) {
    const comprobacion = leerComprobacionSinCambio(ancla);
    return enviar(
      '/activacion/reservar-ranuras',
      { solicitud: comprobada, identidad: leerIdentidadTrabajoDurable(identidad), ancla: comprobacion },
      (valor) => {
        const r = objetoTrabajo(valor, 'comprobacion,estado,solicitud');
        if (
          (r.estado !== 'aplicado' && r.estado !== 'repetido') ||
          JSON.stringify(leerSolicitudActivacion(r.solicitud)) !== JSON.stringify(comprobada) ||
          JSON.stringify(leerComprobacionSinCambio(r.comprobacion)) !== JSON.stringify(comprobacion)
        ) {
          return undefined;
        }
        return { estado: r.estado, solicitud: comprobada, comprobacion };
      },
    );
  }
  return enviar(
    '/activacion/reservar-ranuras',
    { solicitud: comprobada, identidad: leerIdentidadTrabajoDurable(identidad), ancla: leerAnclaRanuras(ancla) },
    (valor) => leerReservaActivacionDurable(valor, comprobada),
  );
}
export function leerRanurasDurable(
  enviar: EnviarDurable,
  solicitud: ReferenciaTrabajo,
  identidad: IdentidadEjecucionGitHub,
) {
  return enviar(
    '/activacion/leer-ranuras',
    { solicitud: leerReferenciaTrabajo(solicitud), identidad: leerIdentidadTrabajoDurable(identidad) },
    (valor) => {
      if (valor === null) {
        return null;
      }
      const o = objetoTrabajo(valor, 'ancla,progreso');
      return { ancla: leerAnclaRanuras(o.ancla), progreso: leerProgresoRanuras(o.progreso) };
    },
  );
}
export function pasoRanurasDurable(
  enviar: EnviarDurable,
  solicitud: ReferenciaTrabajo,
  identidad: IdentidadEjecucionGitHub,
  entrada: { paso: unknown; revision: number },
) {
  const { revision } = entrada;
  const paso = leerPasoIntermedio(entrada.paso);
  return enviar(
    '/activacion/paso-ranuras',
    { solicitud: leerReferenciaTrabajo(solicitud), identidad: leerIdentidadTrabajoDurable(identidad), paso, revision },
    (valor) => {
      const o = objetoTrabajo(valor, 'estado,progreso');
      if (o.estado !== 'aplicado' && o.estado !== 'repetido') {
        return undefined;
      }
      const progreso = leerProgresoRanuras(o.progreso);
      if (progreso.revision !== revision + 1 || JSON.stringify(progreso.ultimoPaso) !== JSON.stringify(paso)) {
        return undefined;
      }
      return { estado: o.estado, progreso };
    },
  );
}
