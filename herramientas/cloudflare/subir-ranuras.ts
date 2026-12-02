/** Sube un único recurso del montaje de dos ranuras; la autoridad otorga el permiso antes de invocarlo. */
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { RUTAS } from '../../src/plataforma/node/rutas.ts';
import { cerrado, ErrorVersionesCloudflare, exigir, objeto, texto } from './contrato-versiones.ts';
import { comprobarPerfilesDosRanuras, verificarDosRanuras } from './dos-ranuras.ts';
import { crearEjecutorWrangler, type EjecutorWrangler, type OrdenWrangler } from './versiones.ts';

const PRIVADO = 0o600;
const ARGUMENTOS_CLI = 3;
const MAX_ENTRADA = 65_536;
const MAX_SALIDA = 16_777_216;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const UUID_VERSION = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const SHA = /^[a-f0-9]{64}$/;
interface Solicitud {
  readonly version: 1;
  readonly montaje: string;
  readonly sha256Pareja: string;
  readonly recurso: 'principal/A' | 'principal/B' | 'cursos';
  readonly intencionId: string;
  readonly configuracion: string;
  readonly configuracionCursos: string;
}
export function archivoPrivado(ruta: unknown): Record<string, unknown> {
  exigir(typeof ruta === 'string' && isAbsolute(ruta) && realpathSync(ruta) === resolve(ruta), 'entrada-invalida');
  const estado = lstatSync(ruta);
  exigir(
    estado.isFile() && !estado.isSymbolicLink() && estado.nlink === 1 && (estado.mode & 0o777) === PRIVADO,
    'entrada-invalida',
  );
  exigir(estado.size > 0 && estado.size <= MAX_ENTRADA, 'entrada-invalida');
  const valor: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(ruta)));
  exigir(objeto(valor), 'entrada-invalida');
  return valor;
}
function solicitudDe(valor: unknown): Solicitud {
  exigir(
    cerrado(valor, 'version,montaje,sha256Pareja,recurso,intencionId,configuracion,configuracionCursos'),
    'entrada-invalida',
  );
  exigir(valor.version === 1 && typeof valor.montaje === 'string' && isAbsolute(valor.montaje), 'entrada-invalida');
  exigir(realpathSync(valor.montaje) === resolve(valor.montaje), 'entrada-invalida');
  exigir(texto(valor.sha256Pareja, SHA) && texto(valor.intencionId, UUID), 'entrada-invalida');
  exigir(['principal/A', 'principal/B', 'cursos'].includes(String(valor.recurso)), 'entrada-invalida');
  exigir(typeof valor.configuracion === 'string' && typeof valor.configuracionCursos === 'string', 'entrada-invalida');
  exigir(valor.configuracion !== valor.configuracionCursos, 'entrada-invalida');
  return valor as unknown as Solicitud;
}
function recursoDe(montaje: string, sha256Pareja: string, recurso: Solicitud['recurso']): string {
  const pareja = verificarDosRanuras(montaje, sha256Pareja);
  exigir(objeto(pareja) && objeto(pareja.recursos) && objeto(pareja.recursos[recurso]), 'artefacto-invalido');
  const huella = pareja.recursos[recurso].sha256Inventario;
  exigir(texto(huella, SHA), 'artefacto-invalido');
  return huella;
}
function entorno(temporal: string, ndjson: string): NodeJS.ProcessEnv {
  const resultado: NodeJS.ProcessEnv = {
    HOME: temporal,
    TMPDIR: temporal,
    CI: 'true',
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_LOG_PATH: join(temporal, 'wrangler.log'),
    WRANGLER_OUTPUT_FILE_PATH: ndjson,
    CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false',
  };
  for (const nombre of ['PATH', 'SYSTEMROOT', 'CLOUDFLARE_API_TOKEN']) {
    if (process.env[nombre] !== undefined) {
      resultado[nombre] = process.env[nombre];
    }
  }
  return resultado;
}
function leerAcuse(archivo: string, nombre: unknown): string {
  const estado = lstatSync(archivo);
  exigir(
    estado.isFile() && !estado.isSymbolicLink() && estado.size > 0 && estado.size <= MAX_SALIDA,
    'resultado-invalido',
  );
  const lineas = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(archivo)).trim().split('\n');
  const registros: unknown[] = lineas.map((linea) => JSON.parse(linea));
  const encontrados = registros.filter((r) => objeto(r) && r.type === 'version-upload');
  exigir(encontrados.length === 1, 'resultado-invalido');
  const registro = encontrados[0];
  exigir(objeto(registro) && registro.version === 1 && registro.worker_name === nombre, 'resultado-invalido');
  exigir(texto(registro.version_id, UUID_VERSION), 'resultado-invalido');
  return registro.version_id;
}

function fuera(raiz: string, destino: string): boolean {
  const rel = relative(realpathSync(raiz), destino);
  return rel === '..' || rel.startsWith('../') || isAbsolute(rel);
}
function prepararOrden(
  solicitud: Solicitud,
  huella: string,
  temporal: string,
): { orden: OrdenWrangler; nombre: unknown } {
  const directorio = join(solicitud.montaje, solicitud.recurso);
  const config = join(directorio, 'wrangler.json');
  const worker = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
  const ndjson = join(temporal, 'wrangler.ndjson');
  const vacio = join(temporal, 'vacio.env');
  writeFileSync(ndjson, '', { flag: 'wx', mode: PRIVADO });
  writeFileSync(vacio, '', { flag: 'wx', mode: PRIVADO });
  const orden: OrdenWrangler = {
    argumentos: [
      'versions',
      'upload',
      '--no-bundle',
      '--keep-vars',
      '--tag',
      solicitud.intencionId,
      '--message',
      huella,
      '--config',
      config,
      '--env-file',
      vacio,
    ],
    cwd: directorio,
    entorno: entorno(temporal, ndjson),
    stdout: join(temporal, 'stdout'),
    stderr: join(temporal, 'stderr'),
    ndjson,
  };
  return { orden, nombre: worker.name };
}
/** Envía exactamente una subida; tras lanzarla cualquier fallo posterior conserva incertidumbre. */
export function subirRecursoRanuras(valor: unknown, ejecutar: EjecutorWrangler = crearEjecutorWrangler()) {
  let lanzado = false;
  let temporal: string | null = null;
  try {
    const solicitud = solicitudDe(valor);
    const perfiles = {
      principal: archivoPrivado(solicitud.configuracion),
      cursos: archivoPrivado(solicitud.configuracionCursos),
    };
    const huella = recursoDe(solicitud.montaje, solicitud.sha256Pareja, solicitud.recurso);
    comprobarPerfilesDosRanuras(solicitud.montaje, perfiles);
    const padre = realpathSync(tmpdir());
    exigir(fuera(solicitud.montaje, padre) && fuera(RUTAS.raiz, padre), 'entrada-invalida');
    temporal = mkdtempSync(join(padre, 'faro-subida-ranuras-'));
    const { orden, nombre } = prepararOrden(solicitud, huella, temporal);
    lanzado = true;
    exigir(ejecutar(orden).status === 0, 'wrangler-incierto');
    const versionId = leerAcuse(orden.ndjson, nombre);
    exigir(recursoDe(solicitud.montaje, solicitud.sha256Pareja, solicitud.recurso) === huella, 'artefacto-invalido');
    comprobarPerfilesDosRanuras(solicitud.montaje, perfiles);
    return {
      version: 1,
      recurso: solicitud.recurso,
      sha256Pareja: solicitud.sha256Pareja,
      sha256Inventario: huella,
      versionId,
    };
  } catch (error) {
    if (lanzado) {
      throw new ErrorVersionesCloudflare('wrangler-incierto', 'incierto');
    }
    throw error instanceof ErrorVersionesCloudflare ? error : new ErrorVersionesCloudflare('entrada-invalida');
  } finally {
    if (temporal !== null) {
      rmSync(temporal, { recursive: true, force: true });
    }
  }
}

if (import.meta.main) {
  try {
    exigir(process.argv.length === ARGUMENTOS_CLI, 'entrada-invalida');
    console.log(JSON.stringify(subirRecursoRanuras(archivoPrivado(process.argv[2]))));
  } catch (error) {
    console.log(
      JSON.stringify({
        version: 1,
        error: error instanceof ErrorVersionesCloudflare ? error.codigo : 'entrada-invalida',
        efecto: error instanceof ErrorVersionesCloudflare ? error.efecto : 'ninguno',
      }),
    );
    process.exitCode = 1;
  }
}
