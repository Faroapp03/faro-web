// El manifiesto de lo que publica la web: el motor (motor/), los datos publicados (paquete/<versión>/) y el resto de
// la web construida (páginas, estilos, guiones, imágenes, tipografías), cada archivo con su SHA-256. Solo quedan fuera
// el service worker y la carpeta firmas/: el service worker lleva la huella del manifiesto y de su firma, así que no
// pueden nombrarse a sí mismos. En una construcción, el motor son los bytes empaquetados que lleva el contexto
// (empaquetado.ts), los mismos de COMPROBADOS; el resto se lee de la web ya terminada (guiones con su huella, mapas de
// integridad y marcador de versión puestos). La construcción lo escribe en firmas/manifiesto.json; el lector del
// dispositivo admite comparar estas huellas sin raíz o comprobar además la cadena de firmas cuando esté configurada.
// El cotejo del artefacto lo rehace con el paquete de origen, datos/ (manifiestoConElPaqueteDeOrigen), y con el ya
// publicado por publicar-paquete.ts: los dos dan los mismos bytes.
// `sin_copia` nombra, dentro de lo firmado, lo publicado que no se sirve a cualquiera tal cual (acceso, administración,
// metadatos del servidor y la página de una dirección que no existe): «Faro verificable» no lo compara.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ARCHIVO_EXCLUSIONES_WEB, exclusionesDeArchivos } from '../../src/comun/exclusiones-de-archivos.ts';
import { paqueteParaPublicar } from '../../src/plataforma/node/paquete-publicado.ts';
import { PAGINA_NO_EXISTE } from '../../src/plataforma/pagina-no-existe.ts';
import { CARPETA_DEL_PAQUETE } from '../../src/plataforma/paquete-publicado.ts';
import { rutaFueraDeLaCopia } from '../../src/plataforma/politica-cache-web.ts';
import { huella } from '../../web/scripts/firmas/firmas.js';
import { FORMATO_DEL_MANIFIESTO } from '../../web/scripts/firmas/manifiesto-firmado.js';
import { CARPETA_DEL_MOTOR, listarArchivos } from './carpeta-del-motor.ts';

/** Un archivo del manifiesto: su ruta desde la raíz de la web y sus bytes, o dónde se leen. */
type ArchivoDelDispositivo = readonly [ruta: string, bytes: string | Uint8Array];

/** Faltan el motor compilado o el paquete: no hay manifiesto que escribir. */
export class FaltaLoQueDescarga extends Error {
  override name = 'FaltaLoQueDescarga';
}

/** Dónde se publica el manifiesto, desde la raíz de la web: lo piden el Worker del motor y «Faro verificable». */
export const MANIFIESTO_PUBLICADO = 'firmas/manifiesto.json';
/** El service worker: lleva la huella del manifiesto y de su firma (FIRMAS), así que el manifiesto no lo nombra. */
const SERVICE_WORKER = 'service-worker.js';
/** La carpeta del manifiesto y de su firma, que tampoco se nombran a sí mismos. */
const CARPETA_DE_LAS_FIRMAS = 'firmas/';

/**
 * Si el manifiesto nombra un archivo publicado: todos, salvo el service worker y lo de firmas/. Es la misma regla
 * para quien lo escribe y para quien coteja un artefacto con él (herramientas/cloudflare/artefacto.ts).
 *
 * @param ruta - La ruta del archivo desde la raíz de la web.
 * @returns Si tiene que estar en el manifiesto.
 */
export function vaEnElManifiesto(ruta: string): boolean {
  return ruta !== SERVICE_WORKER && !ruta.startsWith(CARPETA_DE_LAS_FIRMAS);
}

/**
 * Lo que se escribe en firmas/: JSON con dos espacios y salto de línea final, siempre igual para el mismo valor.
 *
 * @param valor - Un valor que JSON.stringify sabe escribir.
 * @returns Sus bytes en UTF-8.
 */
export function enBytes(valor: unknown): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(valor, null, 2)}\n`);
}

/**
 * Todos los archivos de una carpeta, con su ruta desde `base` separada por «/». Una carpeta que no existe no tiene
 * archivos: así la falta del motor o del paquete llega a manifiestoDe, que la explica con FaltaLoQueDescarga.
 */
function archivosDe(carpeta: string, base: string): string[] {
  if (!existsSync(carpeta)) {
    return [];
  }
  return listarArchivos(carpeta, base);
}

/**
 * El resto de la web construida: lo que publica (sin lo que excluye su .assetsignore, si lo lleva) y no es del motor
 * ni del paquete, que llegan por su cuenta, ni queda fuera del manifiesto.
 */
function restoDeLaWeb(web: string): ArchivoDelDispositivo[] {
  const exclusiones = existsSync(join(web, ARCHIVO_EXCLUSIONES_WEB))
    ? exclusionesDeArchivos(readFileSync(join(web, ARCHIVO_EXCLUSIONES_WEB), 'utf8'))
    : [];
  return archivosDe(web, web)
    .filter(
      (ruta) =>
        vaEnElManifiesto(ruta) &&
        !ruta.startsWith(`${CARPETA_DEL_MOTOR}/`) &&
        !ruta.startsWith(`${CARPETA_DEL_PAQUETE}/`) &&
        !exclusiones.some((patron) => patron.test(ruta)),
    )
    .map((ruta): ArchivoDelDispositivo => [ruta, join(web, ruta)]);
}

/** Lo publicado que no se sirve a cualquiera tal cual: lo que la política deja fuera de la copia y la página 404. */
function sinCopia(rutas: readonly string[]): string[] {
  return rutas.filter((ruta) => rutaFueraDeLaCopia(ruta) || `/${ruta}` === PAGINA_NO_EXISTE);
}

/** El manifiesto de unos archivos (por ruta, en orden) y la versión del paquete; sin motor o sin paquete, falla. */
function manifiestoDe(archivos: readonly ArchivoDelDispositivo[], versionDelPaquete: string): Uint8Array {
  const rutas = archivos.map(([ruta]) => ruta);
  if (
    !rutas.some((ruta) => ruta.startsWith(`${CARPETA_DEL_MOTOR}/`)) ||
    !rutas.some((ruta) => ruta.startsWith(`${CARPETA_DEL_PAQUETE}/`))
  ) {
    throw new FaltaLoQueDescarga('Faltan el motor empaquetado o el paquete publicado en la web construida');
  }
  const ordenados = [...archivos].sort(([a], [b]) => (a < b ? -1 : Number(a > b)));
  const huellas = Object.fromEntries(
    ordenados.map(([ruta, bytes]) => [ruta, huella(typeof bytes === 'string' ? readFileSync(bytes) : bytes)]),
  );
  const reservados = sinCopia(ordenados.map(([ruta]) => ruta));
  return enBytes({
    formato: FORMATO_DEL_MANIFIESTO,
    paquete: versionDelPaquete,
    archivos: huellas,
    ...(reservados.length ? { sin_copia: reservados } : {}),
  });
}

/** El motor compilado de `web`, con la ruta de cada archivo desde la raíz de la web. */
function motorDe(web: string): ArchivoDelDispositivo[] {
  return archivosDe(join(web, CARPETA_DEL_MOTOR), web).map((ruta) => [ruta, join(web, ruta)]);
}

/**
 * El manifiesto de lo publicado para el despliegue: el motor, el paquete de la versión `paquete`, ya copiado en
 * `web`/paquete/<versionDelPaquete>/ (herramientas/publicar-paquete.ts), y el resto de la web tal como está en `web`.
 *
 * @param web - La carpeta de la web publicada.
 * @param versionDelPaquete - La versión del paquete de datos.
 * @param motor - Los bytes del motor empaquetado, por su ruta desde la web; sin ellos, los de `web`/motor/.
 * @returns Los bytes del manifiesto (enBytes).
 * @throws {FaltaLoQueDescarga} Si no hay motor o paquete publicado (carpetas vacías o que no existen).
 */
export function manifiestoDelDispositivo(
  web: string,
  versionDelPaquete: string,
  motor?: ReadonlyMap<string, Uint8Array>,
): Uint8Array {
  const publicado = archivosDe(join(web, CARPETA_DEL_PAQUETE, versionDelPaquete), web).map(
    (ruta): ArchivoDelDispositivo => [ruta, join(web, ruta)],
  );
  const delMotor = motor ? [...motor] : motorDe(web);
  return manifiestoDe([...delMotor, ...publicado, ...restoDeLaWeb(web)], versionDelPaquete);
}

/**
 * El mismo manifiesto con el paquete de su carpeta de origen (`carpetaDelPaquete`, datos/): lo que el servidor
 * local sirve en /paquete/<versión>/ y lo que publicar-paquete.ts copia al desplegar.
 *
 * @param web - La carpeta de la web, con el motor compilado en motor/.
 * @param carpetaDelPaquete - La carpeta de origen del paquete de datos.
 * @returns Los bytes del manifiesto (enBytes).
 * @throws {FaltaLoQueDescarga} Si no hay motor compilado o el paquete no tiene archivos.
 */
export function manifiestoConElPaqueteDeOrigen(web: string, carpetaDelPaquete: string): Uint8Array {
  const { version, archivos } = paqueteParaPublicar(carpetaDelPaquete);
  const delPaquete = archivos.map(
    (archivo): ArchivoDelDispositivo => [
      `${CARPETA_DEL_PAQUETE}/${version}/${archivo}`,
      join(carpetaDelPaquete, archivo),
    ],
  );
  return manifiestoDe([...motorDe(web), ...delPaquete, ...restoDeLaWeb(web)], version);
}
