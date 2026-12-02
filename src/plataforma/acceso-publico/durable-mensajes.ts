/** Lectura acotada de solicitudes y respuestas del registro privado. */
import { type CausaRegistro, FalloDisponibilidad } from '../../administracion/diagnostico-disponibilidad.ts';
import { RevocacionesLlenas } from '../../api/socios/revocaciones.ts';
import { ESTADO_HTTP } from '../../comun/estados-http.ts';
import { esObjeto } from '../../comun/json.ts';

export const CABECERA_PLAZO_LECTURA = 'x-faro-registro-plazo-lectura';

export class AlmacenPublicoNoDisponible extends FalloDisponibilidad {
  override readonly name = 'AlmacenPublicoNoDisponible';
  constructor(mensaje: string, causa: CausaRegistro = 'rechazo-registro') {
    super(causa, mensaje);
  }
}

/** Límite aplicado durante la lectura; cancelar por plazo también corta un flujo que no termina. */
export async function jsonLimitado(mensaje: Request | Response, maximo: number, senal: AbortSignal): Promise<unknown> {
  const lector = mensaje.body?.getReader();
  if (!lector) {
    throw new Error('Mensaje privado vacío');
  }
  const cancelar = (): void => {
    void lector.cancel().catch(() => undefined);
  };
  senal.addEventListener('abort', cancelar, { once: true });
  let total = 0;
  let texto = '';
  const decodificador = new TextDecoder('utf-8', { fatal: true });
  try {
    senal.throwIfAborted();
    for (;;) {
      const { done, value } = await lector.read();
      senal.throwIfAborted();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > maximo) {
        cancelar();
        throw new Error('Mensaje privado demasiado grande');
      }
      texto += decodificador.decode(value, { stream: true });
    }
    texto += decodificador.decode();
    return JSON.parse(texto) as unknown;
  } finally {
    senal.removeEventListener('abort', cancelar);
    lector.releaseLock();
  }
}
export async function conPlazo<T>(ms: number, accion: (senal: AbortSignal) => Promise<T>): Promise<T> {
  const control = new AbortController();
  let reloj: ReturnType<typeof setTimeout> | undefined;
  const vencimiento = new Promise<never>((_resolver, rechazar) => {
    reloj = setTimeout(() => {
      const fallo = new AlmacenPublicoNoDisponible('Almacén público no disponible', 'plazo-registro');
      rechazar(fallo);
      control.abort(fallo);
    }, ms);
  });
  try {
    return await Promise.race([accion(control.signal), vencimiento]);
  } finally {
    clearTimeout(reloj);
  }
}
export async function leerRespuestaPrivada<T>(
  respuesta: Response,
  maximo: number,
  senal: AbortSignal,
  leer: (valor: unknown) => T | undefined,
): Promise<T> {
  const valor = await jsonLimitado(respuesta, maximo, senal);
  if (respuesta.status !== ESTADO_HTTP.correcto) {
    const codigo =
      esObjeto(valor) && Object.hasOwn(valor, 'error') && Object.keys(valor).length === 1 ? valor.error : undefined;
    if (respuesta.status === ESTADO_HTTP.noDisponible && codigo === 'revocaciones_llenas') {
      throw new RevocacionesLlenas('No caben más revocaciones');
    }
    const plazoLectura =
      respuesta.status === ESTADO_HTTP.solicitudIncorrecta &&
      codigo === 'solicitud_invalida' &&
      respuesta.headers.get(CABECERA_PLAZO_LECTURA) === '1';
    throw new AlmacenPublicoNoDisponible(
      'Almacén público no disponible',
      plazoLectura ? 'plazo-lectura-registro' : 'rechazo-registro',
    );
  }
  const leido = leer(valor);
  if (leido === undefined) {
    throw new AlmacenPublicoNoDisponible('Respuesta del almacén público no válida', 'respuesta-registro-invalida');
  }
  return leido;
}

/** Solo solicitudes POST internas a la ruta exacta del registro. */
export function peticionRegistroValida(peticion: Request, url: URL, origen: string): boolean {
  return url.origin === origen && url.href === `${origen}${url.pathname}` && peticion.method === 'POST';
}
