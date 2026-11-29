// Las fuentes con la raíz de una cadena de prueba, solo dentro del proceso de una prueba.
// Lo que admite un artefacto para desplegarlo (herramientas/cloudflare/artefacto.ts con su orden `comprobar`,
// versiones.ts y preparar-despliegue.ts) coteja su firma con la raíz de las fuentes y con ninguna otra: no lee una raíz
// del entorno ni la recibe de quien lo llama. Una prueba que necesita un artefacto que ese cotejo admita no puede
// firmarlo con la clave diaria de lo publicado, que no tiene. Este módulo sustituye, en el proceso que lo pide, el
// módulo de la raíz (web/scripts/firmas/claves-raiz.js) por el mismo texto con las públicas de una cadena de prueba:
// el código del producto se ejecuta tal cual, y el fixture se firma con la clave diaria de esa cadena.
// - En el proceso de la prueba: `await fuentesConRaizDePrueba()` antes de cargar nada del producto que lleve la raíz;
//   lo que la lleve se importa después, con import().
// - En un proceso hijo: Node con `PRECARGA` delante de la orden y la raíz de prueba en FARO_RAIZ_DE_PRUEBA.
// Por eso no importa nada del producto al cargarse: la raíz quedaría cargada antes de poder sustituirla.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

/** La variable con las públicas de la raíz de prueba (herramientas/firmas/raiz-de-prueba.ts). */
const VARIABLE_DE_LA_RAIZ = 'FARO_RAIZ_DE_PRUEBA';
/** La variable con la clave diaria (herramientas/firmas/firmar-manifiesto.ts); aquí, siempre la de prueba. */
const VARIABLE_DE_LA_CLAVE = 'FARO_FIRMA_DIARIA';
/** El módulo de la raíz, por la dirección con que lo carga Node. */
const CLAVES = new URL('../../web/scripts/firmas/claves-raiz.js', import.meta.url).href;
/** La declaración de la raíz, con la forma que conserva para los generadores. */
const DECLARACION = /^export const CLAVES_RAIZ = \[[^;]*\];$/mu;
/** La orden del producto que da una cadena de prueba a otra orden. */
const ORDEN_DE_LA_CADENA = fileURLToPath(new URL('../../herramientas/firmas/raiz-de-prueba.ts', import.meta.url));
const FIRMAR = '../../herramientas/firmas/firmar-manifiesto.ts';
const PLAZO_DE_LA_CADENA_MS = 60_000;

/** El argumento de Node que sustituye la raíz en un proceso hijo, que la recibe en FARO_RAIZ_DE_PRUEBA. */
export const PRECARGA = `--import=${new URL('./precarga-de-la-raiz-de-prueba.ts', import.meta.url).href}`;

/** Las claves públicas de una raíz, como van en claves-raiz.js. */
export type Raices = readonly Readonly<{ algoritmo: string; id: string; publica: string }>[];

/** Lo que una prueba necesita para firmar sus fixtures y para que el cotejo del producto los admita. */
export interface FuentesDePrueba {
  /** La cadena de prueba, en las dos variables de la construcción. */
  readonly entorno: Readonly<Record<string, string>>;
  /** Las públicas de su raíz: la de las fuentes en este proceso. */
  readonly raices: Raices;
  /** El entorno de un proceso hijo lanzado con PRECARGA: solo la raíz, sin la clave diaria. */
  readonly entornoDelHijo: Readonly<Record<string, string>>;
  /** La firma publicada (firmas/manifiesto.firma.json) de un manifiesto, con la clave diaria de la cadena. */
  readonly firmar: (manifiesto: Uint8Array, paquete: string) => Buffer;
}

/**
 * Sustituye en este proceso la raíz de las fuentes. Solo vale antes de que nada la haya cargado.
 *
 * @param raices - Las públicas de la raíz de prueba.
 */
export function sustituirLaRaizDeLasFuentes(raices: Raices): void {
  registerHooks({
    load(url, contexto, siguiente) {
      if (url !== CLAVES) {
        return siguiente(url, contexto);
      }
      const original = readFileSync(fileURLToPath(url), 'utf8');
      if (original.match(new RegExp(DECLARACION.source, 'gmu'))?.length !== 1) {
        throw new Error('claves-raiz.js no conserva la forma de la declaración de CLAVES_RAIZ');
      }
      return {
        format: 'module',
        shortCircuit: true,
        source: original.replace(DECLARACION, () => `export const CLAVES_RAIZ = ${JSON.stringify(raices)};`),
      };
    },
  });
}

/** La cadena de prueba de la batería, si este proceso la hereda entera, o una nueva pedida a la orden del producto. */
function cadenaDePrueba(): Record<string, string> {
  const nombres = [VARIABLE_DE_LA_RAIZ, VARIABLE_DE_LA_CLAVE];
  const heredada = nombres.map((nombre) => process.env[nombre]?.trim() ?? '');
  if (heredada.every(Boolean)) {
    return Object.fromEntries(nombres.map((nombre, indice) => [nombre, heredada[indice] ?? '']));
  }
  // En otro proceso: generarla en este cargaría la raíz de las fuentes antes de sustituirla.
  const imprimir = `process.stdout.write(JSON.stringify(Object.fromEntries(${JSON.stringify(nombres)}.map((n) => [n, process.env[n]]))))`;
  const hecho = spawnSync(process.execPath, [ORDEN_DE_LA_CADENA, '--siempre', process.execPath, '-e', imprimir], {
    encoding: 'utf8',
    timeout: PLAZO_DE_LA_CADENA_MS,
    env: {},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.equal(hecho.status, 0, `No se pudo crear la cadena de prueba: ${hecho.stderr}`);
  return JSON.parse(hecho.stdout) as Record<string, string>;
}

/**
 * Pone en las fuentes de este proceso la raíz de una cadena de prueba y devuelve con qué firmar los fixtures.
 *
 * @returns La cadena, su raíz y el firmador.
 * @throws {AssertionError} Si la raíz de las fuentes ya estaba cargada: hay que llamarla antes de importar el producto.
 */
export async function fuentesConRaizDePrueba(): Promise<FuentesDePrueba> {
  const entorno = cadenaDePrueba();
  const raices = JSON.parse(entorno[VARIABLE_DE_LA_RAIZ] ?? '') as Raices;
  sustituirLaRaizDeLasFuentes(raices);
  const { CLAVES_RAIZ } = (await import(CLAVES)) as { CLAVES_RAIZ: Raices };
  assert.deepEqual(
    CLAVES_RAIZ,
    raices,
    'La raíz de las fuentes ya estaba cargada: fuentesConRaizDePrueba va antes de importar el producto',
  );
  const { firmarManifiesto } = (await import(
    FIRMAR
  )) as typeof import('../../herramientas/firmas/firmar-manifiesto.ts');
  const firmadas = new Map<string, Buffer>();
  return {
    entorno,
    raices,
    entornoDelHijo: { [VARIABLE_DE_LA_RAIZ]: entorno[VARIABLE_DE_LA_RAIZ] ?? '' },
    firmar(manifiesto, paquete) {
      // Una firma por manifiesto: los fixtures repiten el suyo en cada caso.
      const clave = `${paquete}:${createHash('sha256').update(manifiesto).digest('hex')}`;
      let firma = firmadas.get(clave);
      if (firma === undefined) {
        const firmado = firmarManifiesto(manifiesto, paquete, { raices, entorno });
        assert.ok(firmado !== null);
        firma = Buffer.from(firmado);
        firmadas.set(clave, firma);
      }
      return Buffer.from(firma);
    },
  };
}
