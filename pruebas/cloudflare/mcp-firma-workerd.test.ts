/**
 * La firma de las respuestas MCP en workerd de verdad: Miniflare arranca workerd en este equipo, sin red, con la entrada
 * oficial del Worker principal empaquetada (sus datos, como módulos Data), los enlaces del arranque común
 * (worker-miniflare.ts) y las banderas de compatibilidad del principal de producción. Con claves de firma efímeras, las
 * que escribe la orden `firmas:generar -- mcp`, acredita que una respuesta de `/mcp` sale firmada con Ed25519 y
 * ML-DSA-65 y que la acepta el código del dispositivo. Sin la bandera `webcrypto_modern_algorithms`, workerd no trae
 * ML-DSA-65: el firmador no se crea y la API responde 503.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'esbuild';
import { BANDERA_DE_FIRMA_MCP } from '../../herramientas/cloudflare/compatibilidad.ts';
import { META_FIRMA, sobreDeLaRespuesta, TIPO_RESPUESTA_MCP } from '../../src/api/mcp/firma-de-respuesta.ts';
import { esObjeto } from '../../src/comun/json.ts';
import { COMBINACIONES, clavesPublicas, comprobarSobre, FirmaRechazada } from '../../web/scripts/firmas/firmas.js';
import { comprobarSobreNativo } from '../../web/scripts/firmas/nativa.js';
import { opcionesDelWorkerConstruido, type WorkerLocal } from '../navegadores/worker-miniflare.ts';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const DATOS = join(RAIZ, 'datos');
const ENTRADA = join(RAIZ, 'src/plataforma/cloudflare/worker-oficial.ts');
const ORDEN_DE_CLAVES = join(RAIZ, 'herramientas/firmas/generar-claves.ts');
const PRODUCCION = join(RAIZ, 'config/cloudflare/instalaciones/wrangler.produccion.jsonc');
const ORIGEN = 'https://servicio.invalid';
const PLAZO_MS = 120_000;
const CORRECTO = 200;
const NO_DISPONIBLE = 503;
/** El principal administrado, con MCP encendido desde la semilla del panel y sin los otros canales. */
const VARIABLES = {
  FARO_ADMINISTRACION: 'si',
  FARO_PUENTE_CODIGO: 'pin-sintetico-del-puente',
  FARO_ADMIN_ORIGEN: ORIGEN,
  FARO_ADMIN_ACCESS_EQUIPO: 'equipo-sintetico',
  FARO_ADMIN_ACCESS_AUD: 'panel-pruebas',
  FARO_SECRETO_FIRMA: 'firma-sintetica-estable-para-la-firma-mcp-en-workerd',
  FARO_API_SOCIOS: 'no',
  FARO_MCP: 'si',
  FARO_A2A: 'no',
};

interface ClavePublica {
  algoritmo: string;
  id: string;
}

/** Los datos del paquete salen del módulo Worker y van aparte, como en la construcción del producto. */
function datosComoModulos(destino: string): Plugin {
  return {
    name: 'datos-como-modulos-data',
    setup(compilador) {
      compilador.onResolve({ filter: /\.json$/ }, (entrada) => {
        const origen = resolve(entrada.resolveDir, entrada.path);
        if (dirname(origen) !== DATOS) {
          return undefined;
        }
        copyFileSync(origen, join(destino, 'datos', basename(origen)));
        return { path: `./datos/${basename(origen)}`, external: true };
      });
    },
  };
}

/** Una construcción con la forma de dist/: la entrada oficial del principal y una web sin páginas. */
async function construirPrincipal(dist: string): Promise<void> {
  const worker = join(dist, 'worker');
  mkdirSync(join(worker, 'datos'), { recursive: true });
  mkdirSync(join(dist, 'web'));
  writeFileSync(join(dist, 'web/robots.txt'), 'User-agent: *\nDisallow: /\n');
  await build({
    entryPoints: [ENTRADA],
    outfile: join(worker, 'worker.mjs'),
    absWorkingDir: RAIZ,
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2024',
    logLevel: 'silent',
    plugins: [datosComoModulos(worker)],
  });
}

/** Las claves efímeras de la orden `npm run firmas:generar -- mcp --destino <carpeta>`. */
function generarClaves(destino: string): { privada: string; publicas: ClavePublica[] } {
  const orden = spawnSync(process.execPath, [ORDEN_DE_CLAVES, 'mcp', '--destino', destino], { encoding: 'utf8' });
  assert.equal(orden.status, 0, orden.stderr);
  return {
    privada: readFileSync(join(destino, 'mcp.privada.json'), 'utf8'),
    publicas: JSON.parse(readFileSync(join(destino, 'mcp.publica.json'), 'utf8')) as ClavePublica[],
  };
}

/** Las banderas que declara el Worker principal de producción. */
function banderasDeProduccion(): string[] {
  const configuracion: unknown = JSON.parse(readFileSync(PRODUCCION, 'utf8'));
  assert.ok(esObjeto(configuracion) && Array.isArray(configuracion.compatibility_flags));
  return configuracion.compatibility_flags as string[];
}

/** El principal en workerd con los enlaces del arranque común y las banderas dadas. */
function abrir(dist: string, privada: string, banderas: readonly string[]): WorkerLocal {
  const { Miniflare, convertV4MiniflareOptions } = createRequire(import.meta.url)('miniflare');
  const opciones = opcionesDelWorkerConstruido(dist, { bindings: { ...VARIABLES, FARO_FIRMA_MCP_CLAVES: privada } });
  const [principal, ...resto] = opciones.workers;
  assert.ok(principal && resto.length === 0);
  return new Miniflare(
    convertV4MiniflareOptions({ ...opciones, workers: [{ ...principal, compatibilityFlags: [...banderas] }] }),
  );
}

function listarHerramientas(worker: WorkerLocal): Promise<Response> {
  return worker.dispatchFetch(`${ORIGEN}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.10' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
}

/** La firma de un resultado: sus dos claves son las generadas y el código del dispositivo acepta el sobre. */
async function comprobarFirma(resultado: Record<string, unknown>, publicas: ClavePublica[]): Promise<void> {
  assert.ok(esObjeto(resultado._meta), 'el resultado lleva _meta');
  const firma = resultado._meta[META_FIRMA];
  assert.ok(esObjeto(firma) && Array.isArray(firma.firmas), 'el resultado lleva su firma');
  assert.deepEqual(
    firma.firmas.map(({ algoritmo, clave }: { algoritmo: string; clave: string }) => ({ algoritmo, id: clave })),
    publicas.map(({ algoritmo, id }) => ({ algoritmo, id })),
  );
  assert.deepEqual(publicas.map(({ algoritmo }) => algoritmo).sort(), ['ed25519', 'ml-dsa-65']);
  const sobre = sobreDeLaRespuesta(resultado);
  assert.ok(sobre);
  const esperado = {
    tipo: TIPO_RESPUESTA_MCP,
    combinacion: COMBINACIONES.diaria,
    claves: clavesPublicas(publicas, COMBINACIONES.diaria),
  };
  comprobarSobre(sobre, esperado);
  await comprobarSobreNativo(sobre, esperado);
  const cambiado = sobreDeLaRespuesta({ ...resultado, tools: [] });
  assert.ok(cambiado);
  assert.throws(
    () => comprobarSobre(cambiado, esperado),
    (error: unknown) => error instanceof FirmaRechazada && error.motivo === 'firma-no-valida',
  );
}

test('en workerd, el principal firma sus respuestas MCP con las banderas de producción, y sin la de la firma no', {
  timeout: PLAZO_MS,
}, async (t) => {
  const carpeta = mkdtempSync(join(realpathSync(tmpdir()), 'faro-mcp-firma-workerd-'));
  const abiertos = new Set<WorkerLocal>();
  t.after(async () => {
    await Promise.allSettled([...abiertos].map((worker) => worker.dispose()));
    rmSync(carpeta, { recursive: true, force: true });
  });
  const dist = join(carpeta, 'dist');
  await construirPrincipal(dist);
  const { privada, publicas } = generarClaves(join(carpeta, 'claves'));
  const montar = (banderas: readonly string[]) => {
    const worker = abrir(dist, privada, banderas);
    abiertos.add(worker);
    return worker;
  };

  const produccion = banderasDeProduccion();
  const firmada = await listarHerramientas(montar(produccion));
  assert.equal(firmada.status, CORRECTO, 'con las banderas de producción, /mcp responde');
  const respuesta: unknown = await firmada.json();
  assert.ok(esObjeto(respuesta) && esObjeto(respuesta.result), 'la respuesta lleva su resultado');
  assert.ok(Array.isArray(respuesta.result.tools) && respuesta.result.tools.length > 0);
  await comprobarFirma(respuesta.result, publicas);

  const sinLaBandera = produccion.filter((bandera) => bandera !== BANDERA_DE_FIRMA_MCP);
  assert.equal(sinLaBandera.length, produccion.length - 1, 'el contraste quita solo la bandera de la firma');
  const rechazada = await listarHerramientas(montar(sinLaBandera));
  assert.equal(rechazada.status, NO_DISPONIBLE, 'sin la bandera, el firmador no se crea y la API no arranca');
});
