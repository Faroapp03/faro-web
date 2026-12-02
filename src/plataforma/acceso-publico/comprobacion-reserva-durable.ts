import {
  type AutorizacionComprobacionReserva,
  type AutorizarComprobacionReserva,
  esAutorizacionComprobacionReserva,
  type SolicitudComprobacionReserva,
} from '../../administracion/comprobacion-reserva.ts';
import type { IdentidadEjecucionGitHub } from '../../administracion/oidc-github.ts';
import { esObjeto } from '../../comun/json.ts';
import { AlmacenPublicoDurable } from './durable.ts';

/** La comprobación de fase y titularidad corresponde al registro SQLite de la instalación. */
export class AlmacenComprobacionReserva extends AlmacenPublicoDurable {
  autorizarComprobacionReserva: AutorizarComprobacionReserva = (
    solicitud: SolicitudComprobacionReserva,
    identidad: IdentidadEjecucionGitHub,
  ): Promise<AutorizacionComprobacionReserva | null> =>
    this.enviar('/activacion/autorizar-comprobacion-reserva', { solicitud, identidad }, (valor) => {
      if (!esObjeto(valor) || Object.keys(valor).join(',') !== 'autorizacion') {
        return undefined;
      }
      const { autorizacion } = valor;
      return autorizacion === null || esAutorizacionComprobacionReserva(autorizacion) ? autorizacion : undefined;
    });
}
