// La raíz de prueba de las firmas: una cadena efímera (raíz y clave diaria) para construir una web firmada sin la
// clave diaria real. La usan las comprobaciones de calidad, las pruebas que construyen, el servidor local y los
// ensayos en navegador: ninguno de ellos publica, y ninguno debe tener la clave con que se firma lo publicado.
// Es una opción explícita de la construcción (herramientas/web/construir.ts): con FARO_RAIZ_DE_PRUEBA, la web
// construida lleva esas públicas en su copia de firmas/claves-raiz.js en lugar de las de las fuentes, y se firma con
// la clave diaria de prueba de FARO_FIRMA_DIARIA. El resto de la web es el mismo.
// Una web con raíz de prueba no se puede publicar con las herramientas de Faro: el ciclo no deja pasar esa variable a
// su construcción (plataforma_datos/orquestacion/herencia_del_entorno.py) y el cotejo del artefacto
// (herramientas/cloudflare/artefacto.ts, `comprobar`) solo admite la raíz de las fuentes, nunca la del entorno.
// Como orden, ejecuta otra con esa cadena en su entorno: npm run firmas:prueba -- <orden>. Si las fuentes no llevan
// raíz, la ejecuta tal cual, salvo con --siempre. Si el entorno trae la clave diaria de lo publicado, no se usa: la
// orden recibe la de prueba en su lugar. Las claves viven en la memoria de este proceso y en el entorno del que lanza;
// no se escriben en ningún archivo.

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLAVES_RAIZ } from '../../web/scripts/firmas/claves-raiz.js';
import { aBase64, COMBINACIONES, clavesPublicas, FirmaRechazada } from '../../web/scripts/firmas/firmas.js';
import { FORMATO_DEL_MANIFIESTO } from '../../web/scripts/firmas/manifiesto-firmado.js';
import { ejecutar } from '../comun/opciones.ts';
import { generarClaves, publicasDe } from './claves.ts';
import { VARIABLE_DE_LA_CLAVE_DIARIA } from './firmar-manifiesto.ts';
import { claveDiariaCon } from './generar-claves.ts';

/** La variable con las públicas de una raíz de prueba, en JSON, como las de CLAVES_RAIZ. */
export const VARIABLE_DE_LA_RAIZ_DE_PRUEBA = 'FARO_RAIZ_DE_PRUEBA';
/** Dónde lleva la web su raíz, desde la raíz de la web. */
const CLAVES_DE_LA_WEB = 'scripts/firmas/claves-raiz.js';
/** La declaración de la raíz en ese archivo, que conserva su forma escrita para poder sustituirla. */
const DECLARACION = /^export const CLAVES_RAIZ = \[[^;]*\];$/mu;
/** Los días que vale la clave diaria de una cadena de prueba: de sobra para una comprobación o una web local. */
const DIAS_DE_LA_PRUEBA = 90;

/** Las claves públicas de una raíz, como van en claves-raiz.js. */
export type Raices = readonly Readonly<{ algoritmo: string; id: string; publica: string }>[];
/** Un entorno de proceso. */
type Entorno = Readonly<Record<string, string | undefined>>;

/** La raíz con que se construye una web: la de las fuentes o, si el entorno la indica, una de prueba. */
export interface RaizDeLaConstruccion {
  readonly raices: Raices;
  readonly dePrueba: boolean;
}

/** Una raíz de prueba que no se puede usar. */
export class RaizDePruebaInvalida extends Error {
  override name = 'RaizDePruebaInvalida';
}

/**
 * La raíz de una construcción: la de las fuentes, salvo que el entorno traiga una de prueba bien formada.
 *
 * @param entorno - El entorno de quien construye.
 * @returns Las públicas de la raíz y si es de prueba.
 * @throws {RaizDePruebaInvalida} Si la variable no es la lista de las dos públicas de una raíz.
 */
export function raizDeLaConstruccion(entorno: Entorno = process.env): RaizDeLaConstruccion {
  const texto = entorno[VARIABLE_DE_LA_RAIZ_DE_PRUEBA];
  if (!texto?.trim()) {
    return { raices: CLAVES_RAIZ, dePrueba: false };
  }
  try {
    const raices = clavesPublicas(JSON.parse(texto) as unknown, COMBINACIONES.raiz).map(
      ({ algoritmo, id, publica }) => ({ algoritmo, id, publica: aBase64(publica) }),
    );
    return { raices, dePrueba: true };
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof FirmaRechazada) {
      throw new RaizDePruebaInvalida(`${VARIABLE_DE_LA_RAIZ_DE_PRUEBA} no es la lista de las públicas de una raíz`);
    }
    throw error;
  }
}

/**
 * Pone una raíz de prueba en la copia de claves-raiz.js de una web que se está construyendo, antes de empaquetarla, y
 * lo avisa: esa web no es la de las fuentes.
 *
 * @param web - La carpeta de la candidata, con sus módulos aún sin empaquetar.
 * @param raices - Las públicas de la raíz de prueba.
 * @throws {RaizDePruebaInvalida} Si el archivo no conserva la forma de su declaración.
 */
export function ponerRaizDePrueba(web: string, raices: Raices): void {
  const ruta = join(web, CLAVES_DE_LA_WEB);
  const original = readFileSync(ruta, 'utf8');
  if (original.match(new RegExp(DECLARACION.source, 'gmu'))?.length !== 1) {
    throw new RaizDePruebaInvalida(`${CLAVES_DE_LA_WEB} no conserva la forma de la declaración de CLAVES_RAIZ`);
  }
  writeFileSync(ruta, original.replace(DECLARACION, `export const CLAVES_RAIZ = ${JSON.stringify(raices)};`));
  console.warn('Faro: esta web se construye con una raíz de firmas de prueba; no es publicable.');
}

/**
 * Una cadena de prueba nueva, en la forma de las dos variables de la construcción.
 *
 * @param ahora - Desde cuándo vale su clave diaria.
 * @returns FARO_RAIZ_DE_PRUEBA y FARO_FIRMA_DIARIA; la privada de la raíz se descarta.
 */
export function entornoConRaizDePrueba(ahora: Date = new Date()): Record<string, string> {
  const raiz = generarClaves(COMBINACIONES.raiz);
  const { claves, certificado } = claveDiariaCon(raiz, DIAS_DE_LA_PRUEBA, ahora);
  return {
    [VARIABLE_DE_LA_RAIZ_DE_PRUEBA]: JSON.stringify(publicasDe(raiz)),
    [VARIABLE_DE_LA_CLAVE_DIARIA]: JSON.stringify({ formato: FORMATO_DEL_MANIFIESTO, claves, certificado }),
  };
}

/**
 * Lo que necesita el entorno de quien construye sin publicar (calidad, pruebas, servidor local) cuando las fuentes
 * llevan raíz: una cadena de prueba. Sin raíz en las fuentes, nada. Solo se respeta una cadena de prueba completa que
 * ya esté en el entorno, la raíz de prueba con su clave. Una clave diaria sin raíz de prueba es la de lo publicado:
 * quien no publica no firma con ella, así que la cadena nueva la sustituye en el entorno de la construcción.
 *
 * @param entorno - El entorno de quien va a construir.
 * @param siempre - Dar una cadena de prueba aunque las fuentes no lleven raíz.
 * @returns Las variables que hay que poner, encima de las del entorno; vacío si no hace falta ninguna.
 */
export function entornoParaConstruirSinPublicar(
  entorno: Entorno = process.env,
  siempre = false,
): Record<string, string> {
  if (!siempre && CLAVES_RAIZ.length === 0) {
    return {};
  }
  const cadenaDePrueba = Boolean(
    entorno[VARIABLE_DE_LA_RAIZ_DE_PRUEBA]?.trim() && entorno[VARIABLE_DE_LA_CLAVE_DIARIA]?.trim(),
  );
  return cadenaDePrueba ? {} : entornoConRaizDePrueba();
}

function principal(): void {
  const argumentos = process.argv.slice(2);
  const siempre = argumentos[0] === '--siempre';
  const [orden, ...resto] = argumentos
    .slice(siempre ? 1 : 0)
    .filter((argumento, indice) => indice > 0 || argumento !== '--');
  if (!orden) {
    throw new Error('Uso: npm run firmas:prueba -- [--siempre] <orden> [argumentos]');
  }
  const hecho = spawnSync(orden, resto, {
    stdio: 'inherit',
    env: { ...process.env, ...entornoParaConstruirSinPublicar(process.env, siempre) },
  });
  if (hecho.error) {
    throw hecho.error;
  }
  process.exitCode = hecho.status ?? 1;
}

if (import.meta.main) {
  await ejecutar(principal, 'Raíz de prueba');
}
