// El generador de las claves de las firmas de Faro (docs/firmas.md). Una orden, tres juegos:
// - raiz: Ed25519 + SLH-DSA (COMBINACIONES.raiz). Se crea una vez, sin conexión, y sus públicas van en
//   web/scripts/firmas/claves-raiz.js.
// - diaria: Ed25519 + ML-DSA-65 (COMBINACIONES.diaria), con su certificado firmado por la raíz y su caducidad. Su
//   archivo privado es, tal cual, el valor de FARO_FIRMA_DIARIA con que la construcción firma cada manifiesto.
// - mcp: Ed25519 + ML-DSA-65, en la lista que lee el servidor MCP: su archivo privado es el valor de
//   FARO_FIRMA_MCP_CLAVES. No lleva certificado de clave diaria: una clave que vive en el servidor no firma manifiestos.
// Escribe las privadas y las públicas en archivos distintos de la carpeta que se le indique, con permisos 600 y la
// carpeta con 700, y nunca sobrescribe: si algo de lo que va a escribir ya existe, no escribe nada. Por la salida solo
// van las públicas, sus ids (la SHA-256 de cada pública) y los nombres de los archivos. Antes de escribir, lo generado
// pasa por quien lo va a leer: el certificado, por la cadena del dispositivo; las claves MCP, por el firmador del
// servidor.

import { chmodSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { clavesDeFirmaDe, crearFirmadorMcp } from '../../src/api/mcp/firma-de-respuesta.ts';
import {
  COMBINACIONES,
  clavesPublicas,
  comprobarSobre,
  FirmaRechazada,
  TIPOS,
} from '../../web/scripts/firmas/firmas.js';
import { claveDiaria, FORMATO_DEL_MANIFIESTO } from '../../web/scripts/firmas/manifiesto-firmado.js';
import { camposDe } from '../../web/scripts/json.js';
import { ejecutar, orden } from '../comun/opciones.ts';
import {
  type ClavePrivada,
  type ClavePublica,
  ClavesInvalidas,
  contenidoFirmado,
  fechaFirmada,
  firmar,
  generarClaves,
  leerClaves,
  publicasDe,
} from './claves.ts';

/** Los juegos de claves que sabe crear la orden. */
export const JUEGOS = Object.freeze(['raiz', 'diaria', 'mcp'] as const);
export type Juego = (typeof JUEGOS)[number];

/** Los días que vale, por omisión, el certificado de una clave diaria: la raíz la certifica una vez al año. */
export const DIAS_DEL_CERTIFICADO = 365;
/** Milisegundos de un día. */
const MS_POR_DIA = 86_400_000;
/** Solo su dueño lee y escribe los archivos; solo él entra en la carpeta. */
const PERMISOS_DEL_ARCHIVO = 0o600;
const PERMISOS_DE_LA_CARPETA = 0o700;
/** Los permisos del grupo y de los demás: una carpeta que ya existe no puede tener ninguno. */
const PERMISOS_AJENOS = 0o077;

/** Lo que cuenta la orden de lo generado: nada de aquí es secreto. */
export interface Generado {
  readonly juego: Juego;
  readonly destino: string;
  /** Los archivos escritos, privados y públicos, por su nombre en `destino`. */
  readonly archivos: readonly string[];
  readonly claves: readonly ClavePublica[];
  /** Solo en la clave diaria: su vigencia y los ids de las claves de la raíz que la certifican. */
  readonly certificado?: { readonly valida_desde: string; readonly caduca: string; readonly raiz: readonly string[] };
}

/** Con qué se genera: el archivo privado de la raíz (solo para la diaria), los días del certificado y la hora. */
export interface OpcionesDelGenerador {
  readonly raiz?: string | undefined;
  readonly dias?: number | undefined;
  readonly ahora?: Date | undefined;
}

/** Una carpeta de destino o unas opciones con las que no se puede generar sin riesgo. */
export class GeneracionImposible extends Error {
  override name = 'GeneracionImposible';
}

/** Lo que se escribe en cada archivo: su JSON en una línea, que es también el valor de la variable que lo lleva. */
function texto(valor: unknown): string {
  return `${JSON.stringify(valor)}\n`;
}

/**
 * La carpeta de destino, creada con 700 si no existe. Una que ya existe se usa solo si es una carpeta propia sin
 * permisos para el grupo ni para los demás: no se le cambian, y un enlace no se sigue.
 */
function prepararCarpeta(destino: string): void {
  const estado = lstatSync(destino, { throwIfNoEntry: false });
  if (!estado) {
    mkdirSync(destino, { recursive: true, mode: PERMISOS_DE_LA_CARPETA });
    chmodSync(destino, PERMISOS_DE_LA_CARPETA);
    return;
  }
  if (!estado.isDirectory() || estado.isSymbolicLink() || (estado.mode & PERMISOS_AJENOS) !== 0) {
    throw new GeneracionImposible(
      `${destino} ya existe y no es una carpeta reservada a su dueño (permisos 700): indica una carpeta nueva`,
    );
  }
}

/** Escribe todos los archivos o ninguno: si alguno ya existe no se escribe nada, y cada uno se crea con 600. */
function escribirNuevos(destino: string, archivos: ReadonlyMap<string, unknown>): string[] {
  const existentes = [...archivos.keys()].filter((nombre) =>
    lstatSync(join(destino, nombre), { throwIfNoEntry: false }),
  );
  if (existentes.length) {
    throw new GeneracionImposible(`Ya existe ${existentes.join(', ')} en ${destino}: no se sobrescribe ninguna clave`);
  }
  prepararCarpeta(destino);
  for (const [nombre, valor] of archivos) {
    const ruta = join(destino, nombre);
    writeFileSync(ruta, texto(valor), { flag: 'wx', mode: PERMISOS_DEL_ARCHIVO });
    chmodSync(ruta, PERMISOS_DEL_ARCHIVO);
  }
  return [...archivos.keys()];
}

/** Las claves privadas de la raíz, de su archivo ({ formato, claves }), contrastadas una a una. */
function raizDe(archivo: string | undefined) {
  if (!archivo) {
    throw new GeneracionImposible('La clave diaria necesita --raiz <raiz.privada.json>: la certifica la raíz');
  }
  let leido: unknown;
  try {
    leido = JSON.parse(readFileSync(archivo, 'utf8'));
  } catch {
    throw new GeneracionImposible(`No se puede leer la raíz de ${archivo}`);
  }
  const { formato, claves } = camposDe(leido);
  if (formato !== FORMATO_DEL_MANIFIESTO) {
    throw new GeneracionImposible(`${archivo} no es el archivo privado de una raíz`);
  }
  return leerClaves(claves, COMBINACIONES.raiz, 'La raíz');
}

/** La clave diaria nueva de la orden: la certifica la raíz del archivo que se le indica. */
function claveDiariaCertificada({
  raiz: archivo,
  dias = DIAS_DEL_CERTIFICADO,
  ahora = new Date(),
}: OpcionesDelGenerador) {
  if (!Number.isSafeInteger(dias) || dias < 1) {
    throw new GeneracionImposible('--dias debe ser un número entero de días, de 1 en adelante');
  }
  return claveDiariaCon(raizDe(archivo), dias, ahora);
}

/**
 * Una clave diaria nueva y su certificado, firmado por la raíz dada y comprobado como lo comprobará el dispositivo.
 *
 * @param raiz - Las claves de la raíz, con su privada.
 * @param dias - Los días que vale el certificado desde `ahora`.
 * @param ahora - Cuándo empieza a valer.
 * @returns Las claves con su privada, sus públicas, el certificado y su vigencia.
 */
export function claveDiariaCon(raiz: readonly ClavePrivada[], dias: number, ahora: Date) {
  const claves = generarClaves(COMBINACIONES.diaria);
  const publicas = publicasDe(claves);
  const vigencia = {
    valida_desde: fechaFirmada(ahora),
    caduca: fechaFirmada(new Date(ahora.getTime() + dias * MS_POR_DIA)),
  };
  const certificado = firmar(
    TIPOS.certificado,
    contenidoFirmado({ formato: FORMATO_DEL_MANIFIESTO, claves: publicas, ...vigencia }),
    raiz,
  );
  const deLaRaiz = publicasDe(raiz);
  const firmado = comprobarSobre(certificado, {
    tipo: TIPOS.certificado,
    combinacion: COMBINACIONES.raiz,
    claves: clavesPublicas(deLaRaiz, COMBINACIONES.raiz),
  });
  claveDiaria(firmado, ahora.getTime(), []);
  return { claves, publicas, certificado, vigencia: { ...vigencia, raiz: deLaRaiz.map(({ id }) => id) } };
}

/**
 * Genera un juego de claves y lo escribe en `destino`, privadas y públicas por separado.
 *
 * @param juego - raiz, diaria o mcp.
 * @param destino - La carpeta donde se escriben; se crea con 700 y no se sobrescribe nada.
 * @param opciones - Para la diaria, el archivo privado de la raíz y los días del certificado.
 * @returns Lo generado, sin ninguna privada: las públicas, sus ids y los archivos escritos.
 * @throws {GeneracionImposible} Si el destino no es seguro, ya tiene esas claves o faltan opciones.
 */
export async function generar(juego: Juego, destino: string, opciones: OpcionesDelGenerador = {}): Promise<Generado> {
  const carpeta = resolve(destino);
  if (juego === 'raiz') {
    const claves = generarClaves(COMBINACIONES.raiz);
    const publicas = publicasDe(claves);
    const archivos = escribirNuevos(
      carpeta,
      new Map<string, unknown>([
        ['raiz.privada.json', { formato: FORMATO_DEL_MANIFIESTO, claves }],
        ['raiz.publica.json', publicas],
      ]),
    );
    return { juego, destino: carpeta, archivos, claves: publicas };
  }
  if (juego === 'diaria') {
    const { claves, publicas, certificado, vigencia } = claveDiariaCertificada(opciones);
    const archivos = escribirNuevos(
      carpeta,
      new Map<string, unknown>([
        ['diaria.privada.json', { formato: FORMATO_DEL_MANIFIESTO, claves, certificado }],
        ['diaria.publica.json', { formato: FORMATO_DEL_MANIFIESTO, claves: publicas, certificado }],
      ]),
    );
    return { juego, destino: carpeta, archivos, claves: publicas, certificado: vigencia };
  }
  const claves = generarClaves(COMBINACIONES.diaria);
  // El firmador del servidor importa cada clave y comprueba que firma: lo generado es lo que él acepta.
  await crearFirmadorMcp(clavesDeFirmaDe(JSON.stringify(claves)) ?? []);
  const publicas = publicasDe(claves);
  const archivos = escribirNuevos(
    carpeta,
    new Map<string, unknown>([
      ['mcp.privada.json', claves],
      ['mcp.publica.json', publicas],
    ]),
  );
  return { juego, destino: carpeta, archivos, claves: publicas };
}

/** Si un texto nombra uno de los juegos. */
function esJuego(valor: string | undefined): valor is Juego {
  return (JUEGOS as readonly string[]).includes(valor ?? '');
}

async function principal(): Promise<void> {
  const { positionals, values } = orden(
    'npm run firmas:generar -- raiz|diaria|mcp --destino <carpeta> [--raiz <raiz.privada.json>] [--dias <días>]\n' +
      'Escribe las claves privadas y públicas en --destino (carpeta 700, archivos 600) sin sobrescribir nada, e imprime ' +
      'solo las públicas y sus ids. La diaria necesita --raiz, el archivo privado de la raíz que la certifica; --dias ' +
      `es la vigencia de su certificado (${DIAS_DEL_CERTIFICADO} por omisión).`,
  ).leer({
    allowPositionals: true,
    options: { destino: { type: 'string' }, raiz: { type: 'string' }, dias: { type: 'string' } },
  });
  const [juego] = positionals;
  if (positionals.length !== 1 || !esJuego(juego) || !values.destino) {
    throw new GeneracionImposible('Indica raiz, diaria o mcp y --destino <carpeta> (--ayuda)');
  }
  if (juego !== 'diaria' && (values.raiz !== undefined || values.dias !== undefined)) {
    throw new GeneracionImposible('--raiz y --dias solo son de la clave diaria');
  }
  const generado = await generar(juego, values.destino, {
    raiz: values.raiz,
    dias: values.dias === undefined ? undefined : Number(values.dias),
  });
  console.log(JSON.stringify(generado, null, 2));
}

if (import.meta.main) {
  await ejecutar(async () => {
    try {
      await principal();
    } catch (error) {
      // Los fallos previstos se cuentan con su mensaje, que nunca lleva material de una privada.
      if (error instanceof ClavesInvalidas || error instanceof FirmaRechazada || error instanceof GeneracionImposible) {
        throw new Error(error.message);
      }
      throw error;
    }
  }, 'Claves de firma');
}
