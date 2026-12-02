/** Montaje local de dos entregas firmadas. La selección pública queda fija en cada versión del principal. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import avisos from '../../config/cloudflare/avisos-produccion.json' with { type: 'json' };
import { remitenteAvisoDelEntorno } from '../../src/administracion/envio-aviso-correo.ts';
import { ejecutar, orden } from '../comun/opciones.ts';
import { MAX_GZIP_WORKER_RUNTIME } from './activos-de-runtime.ts';
import {
  comprobarArtefactoCloudflare,
  type DescriptorArtefactoCloudflare,
  leerDescriptorArtefactoCloudflare,
} from './artefacto.ts';
import { enlaceDeCorreoAdmitido } from './enlace-de-correo.ts';
import {
  comprobarPareja,
  configuracionDe,
  perfilParaArtefactoCompacto,
  type ServicioCloudflare,
} from './perfil-versiones.ts';

const RANURAS = ['A', 'B'] as const;
const MAX_ASSETS = 20_000;
const MAX_ARCHIVO = 26_214_400;
const MAX_INVENTARIO = 16_777_216;
const MAX_PERFIL = 65_536;
const SHA256 = /^[a-f0-9]{64}$/;
const ADAPTADORES = new URL('./dos-ranuras/', import.meta.url);
const SELECTOR = 'worker/selector.mjs';
const MANIFIESTO = 'pareja.json';
const HUELLAS = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

type Ranura = (typeof RANURAS)[number];
type Recurso = `principal/${Ranura}` | 'cursos';
type Perfil = Record<string, unknown>;

interface Entrega {
  readonly artefacto: string;
  readonly sha256: string;
}

interface Solicitud {
  readonly A: Entrega;
  readonly B: Entrega;
  readonly perfiles: Readonly<Record<ServicioCloudflare, unknown>>;
  readonly destino: string;
}

interface Identidad {
  readonly sha256Artefacto: string;
  readonly revisionCodigo: string;
  readonly huellaPaquete: string;
  readonly sha256ManifiestoPaquete: string;
}

type Montaje = {
  readonly raiz: string;
  readonly descriptor: DescriptorArtefactoCloudflare;
  readonly identidad: Identidad;
};
type Registro = { bytes: number; sha256: string };
type Inventario = Record<string, Registro>;
type Resumen = Record<Recurso, { sha256Inventario: string; archivos: number }>;
type ConfiguracionRecurso = { readonly rol: ServicioCloudflare; readonly config: Perfil; readonly selector?: Ranura };

function canonico(valor: unknown): string {
  return JSON.stringify(valor, (_clave, dato: unknown) =>
    dato && typeof dato === 'object' && !Array.isArray(dato)
      ? Object.fromEntries(
          Object.keys(dato)
            .sort()
            .map((k) => [k, (dato as Perfil)[k]]),
        )
      : dato,
  );
}

function dentro(raiz: string, ruta: string): boolean {
  const rel = relative(raiz, ruta);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('../');
}

function entrega(datos: Entrega): Montaje {
  const raiz = resolve(datos.artefacto);
  comprobarArtefactoCloudflare(raiz, datos.sha256);
  const descriptor = leerDescriptorArtefactoCloudflare(join(raiz, 'artefacto.json'), datos.sha256);
  assert.ok(descriptor.version === 2 && descriptor.destino === 'oficial', 'Se requiere una entrega oficial v2 firmada');
  const { revisionCodigo, huellaPaquete, sha256ManifiestoPaquete } = descriptor;
  return {
    raiz,
    descriptor,
    identidad: { sha256Artefacto: datos.sha256, revisionCodigo, huellaPaquete, sha256ManifiestoPaquete },
  };
}

function perfilesDe(perfiles: Solicitud['perfiles']): Readonly<Record<ServicioCloudflare, Perfil>> {
  const principal = configuracionDe(perfiles.principal, 'principal');
  const cursos = configuracionDe(perfiles.cursos, 'cursos');
  comprobarPareja(principal, cursos);
  return perfilParaArtefactoCompacto({ principal, cursos });
}

function correoDelPrincipal(perfil: Perfil): Perfil {
  const rutas = perfil.routes;
  if (
    !Array.isArray(rutas) ||
    rutas.length !== 1 ||
    rutas[0]?.custom_domain !== true ||
    rutas[0].pattern !== avisos.dominio
  ) {
    return {};
  }
  assert.ok(enlaceDeCorreoAdmitido(perfil.send_email), 'El perfil contiene otro destino o enlace de correo');
  const vars = { FARO_AVISO_REMITENTE: avisos.remitente };
  assert.equal(
    remitenteAvisoDelEntorno(vars, `https://${avisos.dominio}`).estado,
    'configurado',
    'Remitente incompatible con el dominio',
  );
  return { send_email: [{ name: 'AVISOS_CORREO' }], vars };
}

function configuracion(perfiles: Readonly<Record<ServicioCloudflare, Perfil>>, rol: ServicioCloudflare): Perfil {
  const { routes: _rutas, route: _ruta, ...perfil } = perfiles[rol];
  const config = {
    ...perfil,
    main: 'worker/entrada.mjs',
    base_dir: 'worker',
    find_additional_modules: true,
    rules: [...(perfil.rules as unknown[]), { type: 'ESModule', globs: ['**/*.mjs'], fallthrough: true }],
    assets: { ...(perfil.assets as Perfil), directory: 'assets' },
  };
  if (rol === 'cursos') {
    return config;
  }
  const servicios = perfil.services as Perfil[];
  assert.ok(
    servicios.every((s) => s && typeof s.binding === 'string'),
    'Bindings de servicio sin nombre',
  );
  assert.ok(
    servicios.every((s) => s.binding !== 'CURSOS_A' && s.binding !== 'CURSOS_B'),
    'Binding de Cursos ya reservado',
  );
  const legado = servicios.find(({ binding }) => binding === 'CURSOS');
  assert.ok(
    legado && !Object.hasOwn(legado, 'entrypoint'),
    'El binding histórico de Cursos debe usar la entrada por defecto',
  );
  return {
    ...config,
    ...correoDelPrincipal(perfiles.principal),
    services: [
      ...servicios.filter(({ binding }) => binding !== 'CURSOS'),
      ...RANURAS.map((r) => ({ binding: `CURSOS_${r}`, service: legado.service, entrypoint: `Servicio${r}` })),
    ],
  };
}

function guardar(destino: string, datos: string | Buffer): void {
  writeFileSync(destino, datos, { flag: 'wx', mode: 0o600 });
}

function copiar(origen: string, destino: string, esperado: Registro): Buffer {
  mkdirSync(dirname(destino), { mode: 0o700, recursive: true });
  copyFileSync(origen, destino, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  const bytes = readFileSync(destino);
  assert.ok(
    bytes.byteLength === esperado.bytes && HUELLAS(bytes) === esperado.sha256,
    'Cambió un archivo de la entrega',
  );
  return bytes;
}

function rutasDe(archivo: string, rol: ServicioCloudflare, ranura: Ranura): string | undefined {
  const modulo = rol === 'principal' ? 'worker/' : 'worker-cursos/';
  if (archivo.startsWith(modulo)) {
    return `worker/${ranura}/${archivo.slice(modulo.length)}`;
  }
  const runtime = `runtime/${rol}/`;
  if (archivo.startsWith(`${runtime}_faro-paquete-interno/`)) {
    return `assets/${ranura}/assets/${archivo.slice(runtime.length)}`;
  }
  if (rol === 'principal' && archivo.startsWith('web/')) {
    return `assets/${ranura}/assets/${archivo.slice('web/'.length)}`;
  }
  return undefined;
}

function copiarRanura(destino: string, rol: ServicioCloudflare, ranura: Ranura, origen: Montaje) {
  const modulos: Buffer[] = [];
  let activos = 0;
  for (const archivo of origen.descriptor.archivos) {
    const salida = rutasDe(archivo.ruta, rol, ranura);
    if (!salida) {
      continue;
    }
    const bytes = copiar(join(origen.raiz, archivo.ruta), join(destino, salida), archivo);
    if (salida.startsWith('assets/')) {
      activos++;
    } else {
      modulos.push(bytes);
    }
  }
  return { modulos, activos };
}

function pruebaDeRanura(origen: Montaje, rol: ServicioCloudflare) {
  const { huellaPaquete, sha256ManifiestoPaquete, sha256Artefacto } = origen.identidad;
  const prefijo = `runtime/${rol}/`;
  const paquete = `web/paquete/${huellaPaquete}/manifiesto.json`;
  const archivos = origen.descriptor.archivos.flatMap(({ ruta, bytes, sha256 }) => {
    if (ruta.startsWith(`${prefijo}_faro-paquete-interno/`)) {
      return [{ ruta: `/${ruta.slice(prefijo.length)}`, bytes, sha256 }];
    }
    if (rol === 'principal' && ruta === paquete) {
      return [{ ruta: `/${ruta.slice('web/'.length)}`, bytes, sha256 }];
    }
    return [];
  });
  return { huellaPaquete, sha256ManifiestoPaquete, sha256Artefacto, archivos };
}

function montarRecurso(raiz: string, ranuras: Record<Ranura, Montaje>, recurso: ConfiguracionRecurso): void {
  const { rol, config, selector } = recurso;
  const destino = join(raiz, rol === 'principal' ? `principal/${selector}` : 'cursos');
  mkdirSync(join(destino, 'worker'), { recursive: true, mode: 0o700 });
  const partes = RANURAS.map((ranura) => copiarRanura(destino, rol, ranura, ranuras[ranura]));
  const modulos = partes.flatMap((parte) => parte.modulos);
  const activos = partes.reduce((total, parte) => total + parte.activos, 0);
  assert.ok(activos > 0 && activos <= MAX_ASSETS, 'La pareja supera el número de activos admitido');
  for (const [nombre, salida] of [
    [`${rol}.mjs`, 'entrada.mjs'],
    ['ranuras.mjs', 'ranuras.mjs'],
    ['prueba-reserva.mjs', 'prueba-reserva.mjs'],
  ] as const) {
    const datos = readFileSync(new URL(nombre, ADAPTADORES));
    guardar(join(destino, 'worker', salida), datos);
    modulos.push(datos);
  }
  const pruebas = { A: pruebaDeRanura(ranuras.A, rol), B: pruebaDeRanura(ranuras.B, rol) };
  const identidad = Buffer.from(`export const pruebas = ${canonico(pruebas)};\n`);
  guardar(join(destino, 'worker/pruebas-selladas.mjs'), identidad);
  modulos.push(identidad);
  if (selector) {
    const datos = Buffer.from(codigoSelector(selector));
    guardar(join(destino, SELECTOR), datos);
    modulos.push(datos);
  }
  assert.ok(
    gzipSync(Buffer.concat(modulos)).byteLength <= MAX_GZIP_WORKER_RUNTIME,
    'La pareja supera 3 MiB comprimidos',
  );
  guardar(join(destino, 'wrangler.json'), `${canonico(config)}\n`);
}

function codigoSelector(ranura: Ranura): string {
  return `export const ranuraActiva = '${ranura}';\n`;
}

function inventario(raiz: string, desde = raiz, resultado: Inventario = Object.create(null) as Inventario): Inventario {
  assert.ok(lstatSync(desde).isDirectory(), 'Directorio de montaje no verificable');
  for (const nombre of readdirSync(desde)) {
    const ruta = join(desde, nombre);
    const estado = lstatSync(ruta);
    if (estado.isDirectory()) {
      inventario(raiz, ruta, resultado);
    } else {
      assert.ok(
        estado.isFile() && estado.nlink === 1 && estado.size <= MAX_ARCHIVO,
        'Archivo de montaje no verificable',
      );
      const bytes = readFileSync(ruta);
      assert.equal(bytes.byteLength, estado.size);
      resultado[relative(raiz, ruta)] = { bytes: bytes.byteLength, sha256: HUELLAS(bytes) };
    }
  }
  return resultado;
}

function comprobarArbol(raiz: string): Resumen {
  const principal = join(raiz, 'principal');
  assert.ok(lstatSync(principal).isDirectory(), 'Directorio de montaje no verificable');
  assert.deepEqual(readdirSync(principal).sort(), [...RANURAS]);
  const A = inventario(join(raiz, 'principal/A'));
  const B = inventario(join(raiz, 'principal/B'));
  const cursos = inventario(join(raiz, 'cursos'));
  for (const ranura of RANURAS) {
    assert.equal(readFileSync(join(raiz, 'principal', ranura, SELECTOR), 'utf8'), codigoSelector(ranura));
  }
  const { [SELECTOR]: _selectorA, ...comunA } = A;
  const { [SELECTOR]: _selectorB, ...comunB } = B;
  assert.equal(canonico(comunA), canonico(comunB), 'Las versiones principales solo pueden diferir en el selector');
  const resumen = (archivos: Inventario) => ({
    archivos: Object.keys(archivos).length,
    sha256Inventario: HUELLAS(Buffer.from(canonico(archivos))),
  });
  return { 'principal/A': resumen(A), 'principal/B': resumen(B), cursos: resumen(cursos) };
}

/** Prepara tres recursos localmente. La misma instalación proporciona configuración, permisos y claves en ejecución. */
export function prepararDosRanuras(solicitud: Solicitud) {
  const perfiles = perfilesDe(solicitud.perfiles);
  const ranuras = { A: entrega(solicitud.A), B: entrega(solicitud.B) };
  assert.equal(
    ranuras.A.identidad.revisionCodigo,
    ranuras.B.identidad.revisionCodigo,
    'Ambas entregas deben compartir revisión de código',
  );
  const destino = resolve(solicitud.destino);
  assert.equal(realpathSync(dirname(destino)), dirname(destino), 'El directorio padre debe ser real');
  assert.ok(
    RANURAS.every((r) => !dentro(ranuras[r].raiz, destino)),
    'El montaje exige una carpeta fuera de las entregas',
  );
  mkdirSync(destino, { mode: 0o700 });
  const principal = configuracion(perfiles, 'principal');
  for (const r of RANURAS) {
    montarRecurso(destino, ranuras, { rol: 'principal', config: principal, selector: r });
  }
  montarRecurso(destino, ranuras, { rol: 'cursos', config: configuracion(perfiles, 'cursos') });
  const pareja = {
    version: 1,
    ranuras: { A: ranuras.A.identidad, B: ranuras.B.identidad },
    recursos: comprobarArbol(destino),
  };
  const documento = Buffer.from(`${canonico(pareja)}\n`);
  guardar(join(destino, MANIFIESTO), documento);
  return { ...pareja, sha256Pareja: HUELLAS(documento) };
}

/** Exige que las configuraciones del montaje correspondan a los dos perfiles cerrados actuales. */
export function comprobarPerfilesDosRanuras(raiz: string, entrada: Solicitud['perfiles']): void {
  const perfiles = perfilesDe(entrada);
  for (const [directorio, rol] of [
    ['principal/A', 'principal'],
    ['principal/B', 'principal'],
    ['cursos', 'cursos'],
  ] as const) {
    const ruta = join(raiz, directorio, 'wrangler.json');
    const info = lstatSync(ruta);
    assert.ok(info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && info.size <= MAX_PERFIL);
    const actual: unknown = JSON.parse(readFileSync(ruta, 'utf8'));
    assert.equal(canonico(actual), canonico(configuracion(perfiles, rol)), 'El montaje no corresponde a los perfiles');
  }
}

/** Comprueba los bytes exactos antes de entregar cada directorio a un operador de promoción. */
export function verificarDosRanuras(raiz: string, sha256Pareja: string): unknown {
  assert.match(sha256Pareja, SHA256);
  assert.ok(lstatSync(raiz).isDirectory(), 'El montaje debe ser un directorio real');
  assert.deepEqual(readdirSync(raiz).sort(), ['cursos', MANIFIESTO, 'principal']);
  const ruta = join(raiz, MANIFIESTO);
  const estado = lstatSync(ruta);
  assert.ok(estado.isFile() && estado.nlink === 1 && estado.size <= MAX_INVENTARIO);
  const bytes = readFileSync(ruta);
  assert.equal(HUELLAS(bytes), sha256Pareja, 'La huella del montaje no coincide');
  const documento = JSON.parse(bytes.toString('utf8'));
  assert.equal(documento.version, 1);
  assert.equal(canonico(comprobarArbol(raiz)), canonico(documento.recursos));
  return { ...documento, sha256Pareja };
}

function leerJson(ruta: string): unknown {
  const estado = lstatSync(ruta);
  assert.ok(estado.isFile() && estado.size <= MAX_PERFIL, 'Perfil inválido');
  try {
    return JSON.parse(readFileSync(ruta, 'utf8'));
  } catch {
    throw new Error('Perfil JSON inválido');
  }
}

function principal() {
  const uso =
    'dos-ranuras.ts preparar --a <artefacto> --sha-a <sha256> --b <artefacto> --sha-b <sha256> ' +
    '--perfil-principal <json> --perfil-cursos <json> --destino <nuevo> | verificar --destino <montaje> --sha256 <sha256>';
  const { values, positionals } = orden(uso).leer({
    allowPositionals: true,
    options: {
      a: { type: 'string' },
      'sha-a': { type: 'string' },
      b: { type: 'string' },
      'sha-b': { type: 'string' },
      'perfil-principal': { type: 'string' },
      'perfil-cursos': { type: 'string' },
      destino: { type: 'string' },
      sha256: { type: 'string' },
    } as const,
  });
  const [accion] = positionals;
  const { a, 'sha-a': shaA, b, 'sha-b': shaB, 'perfil-principal': p, 'perfil-cursos': c, destino, sha256 } = values;
  assert.ok(positionals.length === 1 && destino, uso);
  if (accion === 'verificar') {
    assert.ok(sha256 && !a && !shaA && !b && !shaB && !p && !c, uso);
    console.log(JSON.stringify(verificarDosRanuras(destino, sha256)));
    return;
  }
  assert.ok(accion === 'preparar' && a && shaA && b && shaB && p && c && !sha256, uso);
  console.log(
    JSON.stringify(
      prepararDosRanuras({
        A: { artefacto: a, sha256: shaA },
        B: { artefacto: b, sha256: shaB },
        perfiles: { principal: leerJson(p), cursos: leerJson(c) },
        destino,
      }),
    ),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void ejecutar(principal, 'Montaje de las dos ranuras');
}
