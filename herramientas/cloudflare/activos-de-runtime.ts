/** Los activos privados y su despiece se construyen a partir del mismo manifiesto que firma la web. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { esObjeto } from '../../src/comun/json.ts';
import { ARCHIVO_DE_CADA_PARTE } from '../../src/plataforma/archivos-del-paquete.ts';
import { RAIZ_PAQUETE_INTERNO } from '../../src/plataforma/cloudflare/paquete-en-activos.ts';

type Servicio = 'principal' | 'cursos';
export const SERVICIOS_RUNTIME = ['principal', 'cursos'] as const;
export const MAX_BLOQUE_RUNTIME = 16_777_216;
export const MAX_BLOQUES_RUNTIME = 8;
const MAX_MANIFIESTO_RUNTIME = 262_144;
export const MAX_GZIP_WORKER_RUNTIME = 3_145_728;
const SHA = /^[a-f0-9]{64}$/;
const HUELLA = /^[a-f0-9]{16}$/;
export const ARCHIVOS_RUNTIME = [...new Set(Object.values(ARCHIVO_DE_CADA_PARTE))].sort();
const manifiestoRuta = (servicio: Servicio) => `runtime/${servicio}/manifiesto.json`;
const bloqueRuta = (servicio: Servicio, huella: string, nombre: string) =>
  `runtime/${servicio}${RAIZ_PAQUETE_INTERNO}${huella}/${nombre}`;
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

interface Pieza {
  readonly nombre: string;
  readonly bytes: number;
  readonly sha256: string;
}
interface Bloque extends Pieza {
  readonly archivos: readonly Pieza[];
}
export interface ManifiestoRuntime {
  readonly huella: string;
  readonly bloques: readonly Bloque[];
}
function exigir(condicion: unknown): asserts condicion {
  if (!condicion) {
    throw new Error('Paquete privado de runtime inválido');
  }
}
function bloqueDe(archivos: readonly Pieza[], partes: readonly Buffer[], indice: number) {
  const bytes = Buffer.concat(partes);
  return { bytes, descriptor: { nombre: `paquete-${indice}.bin`, bytes: bytes.length, sha256: sha(bytes), archivos } };
}

/** Orden y partición estables para que se reproduzca el mismo artefacto con los mismos datos. */
export function crearActivosRuntime(paquete: string, destino: string, huella: string) {
  exigir(HUELLA.test(huella));
  const bytesManifiesto = readFileSync(join(paquete, 'manifiesto.json'));
  exigir(sha(bytesManifiesto).startsWith(huella));
  const canonico: unknown = JSON.parse(bytesManifiesto.toString('utf8'));
  exigir(esObjeto(canonico));
  const bloques: ReturnType<typeof bloqueDe>[] = [];
  let archivos: Pieza[] = [];
  let partes: Buffer[] = [];
  let suma = 0;
  for (const nombre of ARCHIVOS_RUNTIME) {
    const bytes = readFileSync(join(paquete, nombre));
    const esperado = canonico[nombre];
    const sha256 = sha(bytes);
    exigir(esObjeto(esperado) && esperado.sha256 === sha256 && bytes.length > 0 && bytes.length <= MAX_BLOQUE_RUNTIME);
    if (suma + bytes.length > MAX_BLOQUE_RUNTIME) {
      bloques.push(bloqueDe(archivos, partes, bloques.length));
      archivos = [];
      partes = [];
      suma = 0;
    }
    archivos.push({ nombre, bytes: bytes.length, sha256 });
    partes.push(bytes);
    suma += bytes.length;
  }
  if (archivos.length > 0) {
    bloques.push(bloqueDe(archivos, partes, bloques.length));
  }
  exigir(bloques.length >= 1 && bloques.length <= MAX_BLOQUES_RUNTIME);
  const manifiesto = { huella, bloques: bloques.map(({ descriptor }) => descriptor) };
  const rutas: string[] = [];
  for (const servicio of SERVICIOS_RUNTIME) {
    for (const { bytes, descriptor } of bloques) {
      const ruta = bloqueRuta(servicio, huella, descriptor.nombre);
      mkdirSync(dirname(join(destino, ruta)), { recursive: true });
      writeFileSync(join(destino, ruta), bytes, { flag: 'wx' });
      rutas.push(ruta);
    }
    const ruta = manifiestoRuta(servicio);
    writeFileSync(join(destino, ruta), `${JSON.stringify(manifiesto)}\n`, { flag: 'wx' });
    rutas.push(ruta);
  }
  return { manifiesto, rutas: rutas.sort(), bloquesPorServicio: bloques.length };
}
function campos(valor: unknown, esperados: string): valor is Record<string, unknown> {
  return esObjeto(valor) && Object.keys(valor).sort().join(',') === esperados;
}
function pieza(valor: Record<string, unknown>): Pieza {
  const { nombre, bytes, sha256 } = valor;
  exigir(typeof nombre === 'string' && typeof sha256 === 'string' && SHA.test(sha256));
  exigir(typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes > 0 && bytes <= MAX_BLOQUE_RUNTIME);
  return { nombre, bytes, sha256 };
}

/** Comprueba despiece, bytes, faltas y extras para los dos bindings contra el manifiesto canónico del artefacto. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Comprueba cada despiece y la cobertura completa dentro del mismo inventario.
export function verificarActivosRuntime(
  huella: string,
  canonico: Readonly<Record<string, { sha256: string }>>,
  rutas: readonly string[],
  leer: (ruta: string, maximo: number) => Uint8Array,
): void {
  const esperadas = new Set<string>();
  for (const servicio of SERVICIOS_RUNTIME) {
    const ruta = manifiestoRuta(servicio);
    esperadas.add(ruta);
    const manifiesto: unknown = JSON.parse(Buffer.from(leer(ruta, MAX_MANIFIESTO_RUNTIME)).toString('utf8'));
    exigir(campos(manifiesto, 'bloques,huella') && manifiesto.huella === huella && Array.isArray(manifiesto.bloques));
    exigir(manifiesto.bloques.length >= 1 && manifiesto.bloques.length <= MAX_BLOQUES_RUNTIME);
    const vistos: string[] = [];
    for (const [indice, valor] of manifiesto.bloques.entries()) {
      exigir(
        campos(valor, 'archivos,bytes,nombre,sha256') && Array.isArray(valor.archivos) && valor.archivos.length > 0,
      );
      const bloque = pieza(valor);
      exigir(bloque.nombre === `paquete-${indice}.bin`);
      const ruta = bloqueRuta(servicio, huella, bloque.nombre);
      esperadas.add(ruta);
      const bytes = leer(ruta, MAX_BLOQUE_RUNTIME);
      exigir(bloque.bytes === bytes.byteLength && sha(bytes) === bloque.sha256);
      let desde = 0;
      for (const entrada of valor.archivos) {
        exigir(campos(entrada, 'bytes,nombre,sha256'));
        const archivo = pieza(entrada);
        vistos.push(archivo.nombre);
        const hasta = desde + archivo.bytes;
        exigir(hasta <= bloque.bytes && canonico[archivo.nombre]?.sha256 === archivo.sha256);
        exigir(sha(bytes.subarray(desde, hasta)) === archivo.sha256);
        desde = hasta;
      }
      exigir(desde === bloque.bytes);
    }
    exigir(vistos.length === ARCHIVOS_RUNTIME.length && vistos.every((nombre, i) => nombre === ARCHIVOS_RUNTIME[i]));
  }
  exigir(rutas.length === esperadas.size && rutas.every((ruta) => esperadas.has(ruta)));
}
