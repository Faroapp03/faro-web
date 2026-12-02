/** Entrada oficial de portada y acceso general que envuelve la aplicación unificada. */

import { dependeDeLosControles } from '../../api/controles-administrativos.ts';
import { consultarSesionPortal } from '../acceso-publico/consulta-portal-durable.ts';
import type { EspacioAccesoPublicoDurable } from '../acceso-publico/durable.ts';
import { delegarEntradaPortal, epocaDeEntradaPortal } from '../acceso-publico/entrada-portal-durable.ts';
import { AlmacenRecorridoDurable } from '../acceso-publico/recorrido-cliente-durable.ts';
import { SesionesPortalDurable } from '../acceso-publico/sesion-portal-cliente.ts';
import { RUTA_ENTRADA_PORTAL } from '../entrada-del-portal.ts';
import { responderAccesoPortal } from './acceso-portal.ts';
import type { EntornoPrivado } from './acceso-privado.ts';
import { paginaAcceso } from './acceso-web-pagina.ts';
import { activoDeRuta, responderActivoPublico } from './activos-publicos.ts';
import { protegerRespuestaPortal, protegidaPorElPortal } from './cabeceras-portal.ts';
import { delegarCalculo, delegarCalculoPortal, type EntornoCalculo, recibirCalculo } from './calculo-durable.ts';
import { esCanalDeMaquina } from './canales-portal.ts';
import { redireccionAlDominioPrincipal } from './dominio-canonico.ts';
import { type EstadoDeCarga, esRutaDePaqueteInterno } from './paquete-en-activos.ts';
import { CSP_PORTADA, CSP_SCRIPT_CABECERA, PORTADA_PUBLICA } from './portada-publica.ts';
import worker, { crearLectorDePaquete, denegacionDeCanal } from './worker.ts';
import { responderUnificado } from './worker-unificado.ts';

export { AccesoPublicoDurable } from './worker-unificado.ts';

function cabecerasPagina(estilo: string): Headers {
  return new Headers({
    'cache-control': 'no-store',
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `default-src 'none'; script-src '${CSP_SCRIPT_CABECERA}'; style-src '${estilo}'; img-src data: 'self'; font-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
  });
}
function autoridad(espacio: EspacioAccesoPublicoDurable | undefined): SesionesPortalDurable {
  if (!espacio) {
    throw new Error('Falta la autoridad durable');
  }
  return new SesionesPortalDurable(espacio);
}
type EntornoOficial = EntornoPrivado &
  EntornoCalculo & { CALCULO_CONSULTAS?: EspacioAccesoPublicoDurable; POLITICA_DIRECTA_EN_CALCULO?: boolean };

const VARIABLES_DEL_PORTAL = new Set([
  'FARO_CLAVE_GENERAL',
  'FARO_SESION_PORTAL',
  'FARO_LIMITE_PORTAL',
  'FARO_PRUEBAS_CLAVE',
  'FARO_PRUEBAS_LIMITE',
  'FARO_PRUEBAS_ADMINISTRACION',
  'FARO_RECORRIDO_CLAVE',
  'FARO_RECORRIDO_FIRMA',
  'FARO_RECORRIDO_LIMITE',
]);

function entornoDeCanal(entorno: EntornoOficial, politicaDirecta: boolean): EntornoOficial {
  return politicaDirecta ? { ...entorno, POLITICA_DIRECTA_EN_CALCULO: true } : entorno;
}

/** Ejecuta la misma puerta del portal y la misma API con la cuota de CPU del objeto de cálculo. */
export class ConsultasDurable {
  private readonly entorno: EntornoOficial;

  constructor(estado: EstadoDeCarga, entorno: EntornoOficial) {
    this.entorno = { ...entorno, OBTENER_PAQUETE: crearLectorDePaquete(entorno.ASSETS, estado) };
  }

  async fetch(peticion: Request): Promise<Response> {
    const url = new URL(peticion.url);
    const respuesta = await recibirCalculo(
      peticion,
      this.entorno,
      async (original, via) => {
        const interna = url.pathname.startsWith('/api/');
        if (via === 'portal') {
          // La cookie ya se verificó y retiró en la fachada. El carril de portal nunca atiende canales de máquina.
          return interna && !esCanalDeMaquina(original, url.pathname)
            ? (respuestaDeEntrada(original, url, this.entorno) ??
                responderUnificado(original, separarEntornoDelPortal(this.entorno).entorno))
            : new Response(null, { status: 404 });
        }
        const canal = esCanalDeMaquina(original, url.pathname);
        const depende = dependeDeLosControles(url.pathname);
        const entorno = entornoDeCanal(this.entorno, canal && depende);
        return interna || depende
          ? (respuestaDeEntrada(original, url, this.entorno) ?? responderTrasLaEntrada(original, entorno, canal))
          : new Response(null, { status: 404 });
      },
      true,
    );
    return protegerRespuestaPortal(peticion, respuesta, url);
  }
}

export default {
  async scheduled(evento: Parameters<typeof worker.scheduled>[0], variables: EntornoPrivado): Promise<void> {
    const {
      FARO_CLAVE_GENERAL: _clave,
      FARO_SESION_PORTAL: _firma,
      FARO_LIMITE_PORTAL: _limite,
      FARO_PRUEBAS_CLAVE: _pruebas,
      FARO_PRUEBAS_LIMITE: _limitePruebas,
      FARO_PRUEBAS_ADMINISTRACION: _adminPruebas,
      FARO_RECORRIDO_CLAVE: _claveRecorrido,
      FARO_RECORRIDO_FIRMA: _firmaRecorrido,
      FARO_RECORRIDO_LIMITE: _limiteRecorrido,
      ...entorno
    } = variables;
    await worker.scheduled(evento, entorno);
  },
  async fetch(peticion: Request, variables: EntornoOficial): Promise<Response> {
    const url = new URL(peticion.url);
    const directa = respuestaDeEntrada(peticion, url, variables) ?? entradaDelPortal(peticion, url, variables);
    if (directa) {
      return protegerRespuestaPortal(peticion, await directa, url);
    }
    const canal = esCanalDeMaquina(peticion, url.pathname);
    const calculo = variables.CALCULO_CONSULTAS;
    if (calculo && canal && dependeDeLosControles(url.pathname)) {
      const respuesta = await delegarCalculo(peticion, calculo, variables);
      if (protegidaPorElPortal(respuesta)) {
        return respuesta;
      }
      // Si el transporte falla antes de evaluar la política, conservar la denegación del canal cuando está apagado.
      const cerrada = await denegacionDeCanal(peticion, variables, url, VARIABLES_DEL_PORTAL);
      return protegerRespuestaPortal(peticion, cerrada ?? respuesta, url);
    }
    const calcularTrasLaSesion =
      calculo && !canal && url.pathname.startsWith('/api/')
        ? (autenticada: Request) => delegarCalculoPortal(autenticada, calculo, variables)
        : undefined;
    const respuesta = await responderTrasLaEntrada(peticion, variables, canal, calcularTrasLaSesion);
    return calcularTrasLaSesion && protegidaPorElPortal(respuesta)
      ? respuesta
      : protegerRespuestaPortal(peticion, respuesta, url);
  },
};

function respuestaDeEntrada(
  peticion: Request,
  url: URL,
  variables: EntornoOficial,
): Response | Promise<Response> | null {
  if (esRutaDePaqueteInterno(url.pathname)) {
    return new Response(null, { status: 404 });
  }
  // Antes que nada público: si www llegara al Worker sin la regla de la zona, no habría dos copias del sitio.
  const principal = redireccionAlDominioPrincipal(url);
  if (principal) {
    return principal;
  }
  const lectura = peticion.method === 'GET' || peticion.method === 'HEAD';
  if (url.protocol === 'http:' && lectura) {
    const destino = new URL(url);
    destino.protocol = 'https:';
    return new Response(null, { status: 308, headers: { location: destino.href, 'cache-control': 'no-store' } });
  }
  if (url.protocol !== 'https:') {
    return new Response(null, { status: 403, headers: { 'cache-control': 'no-store' } });
  }
  return lectura ? respuestaPublica(peticion, url, variables) : null;
}

function entradaDelPortal(peticion: Request, url: URL, variables: EntornoOficial): Promise<Response> | null {
  const registro = variables.REGISTRO_SOCIOS as EspacioAccesoPublicoDurable | undefined;
  if (peticion.method !== 'POST' || url.pathname !== RUTA_ENTRADA_PORTAL || !registro) {
    return null;
  }
  const epoca = epocaDeEntradaPortal(variables);
  return epoca ? delegarEntradaPortal(peticion, registro, url.origin, epoca) : null;
}

function separarEntornoDelPortal(variables: EntornoOficial) {
  const {
    FARO_CLAVE_GENERAL: clave,
    FARO_SESION_PORTAL: firma,
    FARO_LIMITE_PORTAL: claveLimite,
    FARO_PRUEBAS_CLAVE: _pruebas,
    FARO_PRUEBAS_LIMITE: _limitePruebas,
    FARO_PRUEBAS_ADMINISTRACION: _adminPruebas,
    ...entorno
  } = variables;
  return { clave, firma, claveLimite, entorno };
}

function responderTrasLaEntrada(
  peticion: Request,
  variables: EntornoOficial,
  canal: boolean,
  calcularTrasLaSesion?: (peticion: Request) => Promise<Response>,
): Promise<Response> {
  const { clave, firma, claveLimite, entorno } = separarEntornoDelPortal(variables);
  if (canal) {
    return responderUnificado(peticion, entorno);
  }
  const espacio = entorno.REGISTRO_SOCIOS as EspacioAccesoPublicoDurable | undefined;
  const consulta =
    calcularTrasLaSesion && (peticion.method === 'GET' || peticion.method === 'HEAD')
      ? {
          comprobar: (token: string, signal: AbortSignal) => consultarSesionPortal(espacio, variables, token, signal),
          delegar: calcularTrasLaSesion,
        }
      : undefined;
  return responderAccesoPortal(peticion, {
    clave,
    firma,
    claveLimite,
    paginaAcceso,
    registrarSesion: (huella, caduca) => autoridad(espacio).registrarSesion(huella, caduca),
    sesionActiva: (huella) => autoridad(espacio).sesionActiva(huella),
    revocarSesion: (huella) => autoridad(espacio).revocarSesion(huella),
    sesionesDisponibles: () => autoridad(espacio).sesionesDisponibles(),
    consumirIntento: (huella) => {
      if (!espacio) {
        throw new Error('Falta la autoridad durable');
      }
      return new AlmacenRecorridoDurable(espacio).consumirIntentoRecorrido(huella);
    },
    delegar: calcularTrasLaSesion ?? ((autenticada) => responderUnificado(autenticada, entorno)),
    ...(consulta && { consultaDelegada: consulta }),
  });
}

/**
 * Lo que una lectura obtiene sin sesión: robots.txt, la portada y lo que comparten la portada y el acceso; null si la
 * ruta no es ninguna de ellas.
 */
function respuestaPublica(peticion: Request, url: URL, variables: EntornoPrivado): Response | Promise<Response> | null {
  if (url.pathname === '/') {
    return new Response(peticion.method === 'HEAD' ? null : PORTADA_PUBLICA, {
      headers: cabecerasPagina(CSP_PORTADA),
    });
  }
  const activo = activoDeRuta(url.pathname);
  if (activo) {
    return responderActivoPublico(peticion, activo, variables.ASSETS);
  }
  return respuestaRobots(peticion, url);
}

function respuestaRobots(peticion: Request, url: URL): Response | null {
  if (url.pathname !== '/robots.txt') {
    return null;
  }
  return new Response(peticion.method === 'HEAD' ? null : 'User-agent: *\nDisallow: /\n', {
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}
