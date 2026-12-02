/** Lee el selector de un UUID de Worker exacto; no cambia ninguna versión ni imprime configuración o tokens. */
import { createHash } from 'node:crypto';
import { ESTADO_HTTP } from '../../src/comun/estados-http.ts';
import { cabecerasIdentidadWeb } from '../../src/comun/identidad-web.ts';
import { pedirSinRedirecciones } from '../../src/comun/salida-sin-redirecciones.ts';
import { jsonLimitado } from '../../src/plataforma/acceso-publico/respuesta-durable.ts';
import { cerrado, ErrorVersionesCloudflare, exigir, objeto, texto } from './contrato-versiones.ts';
import { comprobarPareja, configuracionDe } from './perfil-versiones.ts';
import { archivoPrivado } from './subir-ranuras.ts';

const MAX_PAGINAS = 12;
const POR_PAGINA = 100;
const LIMITE_LISTA = 524_288;
const LIMITE_MODULOS = 48_234_496;
const PLAZO_MS = 30_000;
const ARGUMENTOS_CLI = 3;
const MAX_SELECTOR_BASE64 = 256;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ID_WORKER = /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/;
const SELECTORES = ["export const ranuraActiva = 'A';\n", "export const ranuraActiva = 'B';\n"] as const;
interface Solicitud {
  configuracion: string;
  configuracionCursos: string;
  versionId: string;
}
function solicitudDe(valor: unknown): Solicitud {
  exigir(cerrado(valor, 'configuracion,configuracionCursos,versionId'), 'entrada-invalida');
  exigir(typeof valor.configuracion === 'string' && typeof valor.configuracionCursos === 'string', 'entrada-invalida');
  exigir(valor.configuracion !== valor.configuracionCursos && texto(valor.versionId, UUID), 'entrada-invalida');
  return valor as unknown as Solicitud;
}
async function pedirJson(
  url: string,
  token: string,
  limite: number,
  pedir: typeof fetch,
): Promise<Record<string, unknown>> {
  const senal = AbortSignal.timeout(PLAZO_MS);
  const respuesta = await pedirSinRedirecciones(
    url,
    {
      method: 'GET',
      signal: senal,
      headers: cabecerasIdentidadWeb({
        authorization: `Bearer ${token}`,
        'cloudflare-workers-script-api-date': '2025-08-01',
      }),
    },
    pedir,
  );
  if (respuesta.status !== ESTADO_HTTP.correcto) {
    void respuesta.body?.cancel().catch(() => undefined);
    throw new ErrorVersionesCloudflare('resultado-invalido');
  }
  const documento = await jsonLimitado(respuesta, limite, senal);
  exigir(objeto(documento) && documento.success === true, 'resultado-invalido');
  return documento;
}
async function idDelWorker(base: string, nombre: unknown, token: string, pedir: typeof fetch): Promise<string> {
  let encontrado: string | null = null;
  let total = 1;
  for (let pagina = 1; pagina <= total; pagina++) {
    const documento = await pedirJson(
      `${base}?page=${pagina}&per_page=${POR_PAGINA}&order_by=name&order=asc`,
      token,
      LIMITE_LISTA,
      pedir,
    );
    exigir(Array.isArray(documento.result) && objeto(documento.result_info), 'resultado-invalido');
    const info = documento.result_info;
    exigir(
      info.page === pagina && typeof info.total_pages === 'number' && Number.isSafeInteger(info.total_pages),
      'resultado-invalido',
    );
    exigir(
      info.total_pages >= 1 && info.total_pages <= MAX_PAGINAS && (pagina === 1 || info.total_pages === total),
      'resultado-invalido',
    );
    total = info.total_pages;
    for (const item of documento.result) {
      if (objeto(item) && item.name === nombre) {
        exigir(encontrado === null && texto(item.id, ID_WORKER), 'resultado-invalido');
        encontrado = item.id;
      }
    }
  }
  exigir(encontrado !== null, 'resultado-invalido');
  return encontrado;
}
function selectorDe(documento: Record<string, unknown>, versionId: string): string {
  const contenido = documento.result;
  const ficha = Array.isArray(contenido) && contenido.length === 1 ? contenido[0] : contenido;
  exigir(objeto(ficha) && ficha.id === versionId && Array.isArray(ficha.modules), 'resultado-invalido');
  const coincidencias = ficha.modules.filter(
    (m: unknown) => objeto(m) && ['selector.mjs', './selector.mjs'].includes(String(m.name)),
  );
  exigir(coincidencias.length === 1 && objeto(coincidencias[0]), 'resultado-invalido');
  const codificado = coincidencias[0].content_base64;
  exigir(
    typeof codificado === 'string' &&
      codificado.length <= MAX_SELECTOR_BASE64 &&
      /^[A-Za-z0-9+/]*={0,2}$/.test(codificado),
    'resultado-invalido',
  );
  const bytes = Buffer.from(codificado, 'base64');
  exigir(bytes.toString('base64') === codificado, 'resultado-invalido');
  const selector = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  exigir((SELECTORES as readonly string[]).includes(selector), 'resultado-invalido');
  return selector;
}
async function fichaDeVersion(solicitud: Solicitud, rol: 'principal' | 'cursos', pedir: typeof fetch) {
  const principal = configuracionDe(archivoPrivado(solicitud.configuracion), 'principal');
  const cursos = configuracionDe(archivoPrivado(solicitud.configuracionCursos), 'cursos');
  comprobarPareja(principal, cursos);
  const token = process.env.CLOUDFLARE_API_TOKEN;
  exigir(typeof token === 'string' && token.length > 0 && !/[\r\n]/.test(token), 'configuracion-incompatible');
  const base = `https://api.cloudflare.com/client/v4/accounts/${principal.account_id}/workers/workers`;
  const workerId = await idDelWorker(base, (rol === 'principal' ? principal : cursos).name, token, pedir);
  return pedirJson(`${base}/${workerId}/versions/${solicitud.versionId}?include=modules`, token, LIMITE_MODULOS, pedir);
}

/** Devuelve el módulo canónico tras identificar por nombre exacto el Worker y consultar su versión inmutable. */
export async function leerSelectorVersion(valor: unknown, pedir: typeof fetch = fetch) {
  const solicitud = solicitudDe(valor);
  const ficha = await fichaDeVersion(solicitud, 'principal', pedir);
  const selector = selectorDe(ficha, solicitud.versionId);
  return {
    versionId: solicitud.versionId,
    selector,
    sha256Selector: createHash('sha256').update(selector).digest('hex'),
  };
}
/** Identifica los bytes de todos los módulos de un UUID antes de cambiar tráfico. */
export async function huellasDeModulosVersion(
  valor: unknown,
  rol: 'principal' | 'cursos',
  pedir: typeof fetch = fetch,
) {
  exigir(rol === 'principal' || rol === 'cursos', 'entrada-invalida');
  const solicitud = solicitudDe(valor);
  const { result } = await fichaDeVersion(solicitud, rol, pedir);
  const ficha = Array.isArray(result) && result.length === 1 ? result[0] : result;
  exigir(objeto(ficha) && ficha.id === solicitud.versionId && Array.isArray(ficha.modules), 'resultado-invalido');
  const huellas: Record<string, { bytes: number; sha256: string }> = Object.create(null);
  for (const modulo of ficha.modules) {
    exigir(objeto(modulo) && typeof modulo.name === 'string', 'resultado-invalido');
    const nombre = modulo.name.replace(/^\.\//, '');
    exigir(
      /^[A-Za-z0-9._/-]+$/.test(nombre) && !nombre.split('/').some((p) => !p || p === '..' || p === '.'),
      'resultado-invalido',
    );
    exigir(!Object.hasOwn(huellas, nombre) && typeof modulo.content_base64 === 'string', 'resultado-invalido');
    const bytes = Buffer.from(modulo.content_base64, 'base64');
    exigir(bytes.toString('base64') === modulo.content_base64, 'resultado-invalido');
    huellas[nombre] = { bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  return { versionId: solicitud.versionId, modulos: huellas };
}

if (import.meta.main) {
  try {
    exigir(process.argv.length === ARGUMENTOS_CLI, 'entrada-invalida');
    console.log(JSON.stringify(await leerSelectorVersion(archivoPrivado(process.argv[2]))));
  } catch (error) {
    console.log(
      JSON.stringify({
        version: 1,
        error: error instanceof ErrorVersionesCloudflare ? error.codigo : 'resultado-invalido',
      }),
    );
    process.exitCode = 1;
  }
}
