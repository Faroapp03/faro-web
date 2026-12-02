import { registrar503 } from '../../administracion/diagnostico-disponibilidad.ts';
import { enlaceCorreoDelEntorno } from '../../administracion/envio-aviso-correo.ts';
import { registrarErrorOperativo } from '../../api/errores.ts';
import { problema, respuestaConProblema, respuestaDeProblema } from '../../api/http.ts';
import { ESTADO_HTTP } from '../../comun/estados-http.ts';
import { AlmacenComprobacionReserva } from '../acceso-publico/comprobacion-reserva-durable.ts';
import type { EspacioAccesoPublicoDurable } from '../acceso-publico/durable.ts';
import { conCabecerasDeLaApi, VALOR_HSTS } from '../cabeceras-web.ts';
import { mismasVariables } from '../configuracion.ts';
import { type AdministracionCloudflare, prepararAdministracionCloudflare } from './administracion.ts';
import type { Entorno } from './worker.ts';

interface InstanciaPanel {
  readonly variables: Record<string, string>;
  readonly registro: EspacioAccesoPublicoDurable | undefined;
  readonly montaje: Promise<AdministracionCloudflare>;
}
let panelActivo: InstanciaPanel | null = null;

/** Variables del perfil del servicio. El pin del relevo de código pertenece al mantenimiento. */
export function variablesDeTexto(env: Entorno, excluir?: ReadonlySet<string>): Record<string, string> {
  const salida: Record<string, string> = Object.create(null);
  for (const [nombre, valor] of Object.entries(env)) {
    if (typeof valor === 'string' && nombre !== 'FARO_PUENTE_CODIGO' && !excluir?.has(nombre)) {
      salida[nombre] = valor;
    }
  }
  return salida;
}

/** Un valor inválido también reserva rutas: fallará configurando, sin caer a archivos estáticos. */
export function modoAdministrado(env: Entorno): boolean {
  return env.FARO_ADMINISTRACION !== undefined && env.FARO_ADMINISTRACION !== 'no';
}
export function panelDelEntorno(env: Entorno, variables = variablesDeTexto(env)): Promise<AdministracionCloudflare> {
  if (
    panelActivo &&
    panelActivo.registro === env.REGISTRO_SOCIOS &&
    mismasVariables(panelActivo.variables, variables)
  ) {
    return panelActivo.montaje;
  }
  const montaje = prepararAdministracionCloudflare(
    variables,
    env.REGISTRO_SOCIOS,
    enlaceCorreoDelEntorno(env.AVISOS_CORREO),
  );
  const candidato = { variables, registro: env.REGISTRO_SOCIOS, montaje };
  panelActivo = candidato;
  void montaje.catch(() => {
    if (panelActivo === candidato) {
      panelActivo = null;
    }
  });
  return montaje;
}
/**
 * Deja en el registro de Cloudflare por qué la administración no ha podido atender una petición (su montaje o su
 * autoridad durable han fallado), como respuestaNoConfigurado: la persona solo recibe el 503.
 */
function registrarAdministracionNoDisponible(error: unknown): void {
  registrarErrorOperativo('montaje-conectividad', error);
}
async function responderPanel(peticion: Request, env: Entorno): Promise<Response> {
  if (!modoAdministrado(env)) {
    return new Response(null, { status: ESTADO_HTTP.noEncontrado, headers: { 'cache-control': 'no-store' } });
  }
  try {
    const montaje = await panelDelEntorno(env);
    return await (await montaje.obtenerPanel()).responder(peticion);
  } catch (error) {
    registrarAdministracionNoDisponible(error);
    return registrar503('panel-montaje', problemaNoConfigurado(peticion), error, 'montaje-fallido');
  }
}
async function responderWebPanel(peticion: Request, env: Entorno): Promise<Response> {
  if (!modoAdministrado(env)) {
    return new Response(null, { status: ESTADO_HTTP.noEncontrado, headers: { 'cache-control': 'no-store' } });
  }
  try {
    const montaje = await panelDelEntorno(env);
    return await montaje.responderRecurso(peticion, (_ruta, recurso) => env.ASSETS.fetch(recurso));
  } catch (error) {
    registrarAdministracionNoDisponible(error);
    const salida = new Response(null, { status: ESTADO_HTTP.noDisponible, headers: { 'cache-control': 'no-store' } });
    return registrar503('panel-montaje', salida, error, 'montaje-fallido');
  }
}
export async function responderNamespaceAdministrativo(peticion: Request, env: Entorno, url: URL): Promise<Response> {
  if (url.pathname.startsWith('/administracion/api/')) {
    return conCabecerasDeLaApi(await responderPanel(peticion, env));
  }
  const respuesta = await responderWebPanel(peticion, env);
  respuesta.headers.set('strict-transport-security', VALOR_HSTS);
  return respuesta;
}
/** Lo que las llamadas de máquina del mantenimiento necesitan saber de este entorno. */
export function mantenimientoDelEntorno(env: Entorno) {
  const accesoComprobacionReserva =
    env.COMPROBAR_RESERVA && env.REGISTRO_SOCIOS
      ? {
          autorizar: new AlmacenComprobacionReserva(env.REGISTRO_SOCIOS).autorizarComprobacionReserva,
          comprobar: env.COMPROBAR_RESERVA,
        }
      : undefined;
  const variables = variablesDeTexto(env);
  if (typeof env.FARO_PUENTE_CODIGO === 'string') {
    variables.FARO_PUENTE_CODIGO = env.FARO_PUENTE_CODIGO;
  }
  return {
    ...(accesoComprobacionReserva ? { accesoComprobacionReserva } : {}),
    ...(env.COMPROBAR_PUENTE ? { comprobarPuente: env.COMPROBAR_PUENTE } : {}),
    administrado: modoAdministrado(env),
    variables,
    metadatosVersion: env.CF_VERSION_METADATA,
    assets: env.ASSETS,
    obtenerPanel: async () => (await panelDelEntorno(env)).obtenerPanel(),
    registrarNoDisponible: registrarAdministracionNoDisponible,
  };
}
export async function catalogoAdministrado(peticion: Request, env: Entorno): Promise<Response> {
  try {
    const montaje = await panelDelEntorno(env);
    return await (await montaje.obtenerPanel()).catalogo(peticion);
  } catch (error) {
    registrarAdministracionNoDisponible(error);
    return new Response(peticion.method === 'HEAD' ? null : JSON.stringify({ error: 'no_disponible' }), {
      status: ESTADO_HTTP.noDisponible,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }
}

/** El 503 de la API sin configurar, sin registrar nada: quien lo usa ya ha dejado el motivo en el registro. */
export function problemaNoConfigurado(peticion: Request): Response {
  const detalle = 'La API de Faro no está disponible en este servidor.';
  return respuestaConProblema(
    peticion,
    [],
    respuestaDeProblema(problema(ESTADO_HTTP.noDisponible, 'no_configurado', detalle)),
  );
}
