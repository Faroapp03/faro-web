// La firma del manifiesto del dispositivo al construir la web. Si la web lleva la raíz de las firmas
// (web/scripts/firmas/claves-raiz.js), el Worker del motor no usa nada sin un manifiesto firmado hasta ella
// (web/scripts/motor-local/worker.js): la construcción firma entonces la declaración del manifiesto con la clave
// diaria, que llega en la variable FARO_FIRMA_DIARIA junto a su certificado, y publica firmas/manifiesto.firma.json.
// Sin raíz no hace nada, ni lee la variable. Con raíz y sin clave, o con una clave que el dispositivo no aceptaría
// (caducada, retirada, de otra raíz), falla y no hay web: nunca se construye una que el dispositivo rechazaría.
// Lo firmado se vuelve a comprobar antes de darlo por bueno con la cadena del dispositivo (cadenaDelManifiesto y
// comprobarSobre): el mismo código que lo aceptará o lo rechazará después. La declaración, el certificado y el archivo
// de la firma tienen la forma que lee web/scripts/firmas/manifiesto-firmado.js; el esquema completo está en
// docs/firmas.md.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLAVES_DIARIAS_RETIRADAS, CLAVES_RAIZ } from '../../web/scripts/firmas/claves-raiz.js';
import {
  COMBINACIONES,
  clavesPublicas,
  comprobarSobre,
  FirmaRechazada,
  huella,
  TIPOS,
} from '../../web/scripts/firmas/firmas.js';
import {
  cadenaDelManifiesto,
  claveDiaria,
  FORMATO_DEL_MANIFIESTO,
} from '../../web/scripts/firmas/manifiesto-firmado.js';
import { camposDe } from '../../web/scripts/json.js';
import { enBytes, MANIFIESTO_PUBLICADO } from '../web/manifiesto-del-dispositivo.ts';
import { ClavesInvalidas, contenidoFirmado, fechaFirmada, firmar, leerClaves, publicasDe } from './claves.ts';

/** La variable con la clave diaria y su certificado: { formato, claves, certificado } en JSON (docs/firmas.md). */
export const VARIABLE_DE_LA_CLAVE_DIARIA = 'FARO_FIRMA_DIARIA';
/** La variable, opcional, con los días que vale la firma de cada manifiesto; sin ella, hasta que caduque la clave. */
export const VARIABLE_DE_LA_VIGENCIA = 'FARO_FIRMA_DIARIA_DIAS';
/** Dónde se publica la firma del manifiesto, desde la raíz de la web: lo piden el Worker y «Faro verificable». */
export const FIRMA_PUBLICADA = 'firmas/manifiesto.firma.json';

/** Milisegundos de un día. */
const MS_POR_DIA = 86_400_000;
/** Milisegundos de una hora. */
const MS_POR_HORA = 3_600_000;
/** Con menos días de vigencia en el certificado de la clave diaria, la construcción avisa de que toca renovarlo. */
const DIAS_DE_AVISO = 60;
/**
 * Lo mínimo que tiene que valer una firma para publicarla: con menos, la web quedaría inservible antes de que diera
 * tiempo a renovar la clave y volver a publicar. Ni la construcción firma por debajo ni el cotejo del artefacto lo
 * admite (herramientas/cloudflare/artefacto.ts).
 */
export const DIAS_MINIMOS_DE_LA_FIRMA = 3;
/**
 * Lo menos que admite FARO_FIRMA_DIARIA_DIAS: una firma tiene que seguir valiendo al acabar el margen, así que con
 * los días del margen justos caducaría en ese mismo instante y la construcción la rechazaría sin decir por qué.
 */
export const DIAS_MINIMOS_DE_LA_VIGENCIA = DIAS_MINIMOS_DE_LA_FIRMA + 1;
/** Horas que se adelanta el comienzo de la vigencia de cada firma respecto a la hora en que se construye. */
const HORAS_DE_HOLGURA_DEL_RELOJ = 24;
/**
 * Cuánto puede ir atrasado el reloj de un dispositivo sin que rechace una web recién publicada: la declaración empieza
 * a valer este tiempo antes de construirse, o desde que vale el certificado de la clave diaria si es más reciente.
 */
export const HOLGURA_DEL_RELOJ_MS = HORAS_DE_HOLGURA_DEL_RELOJ * MS_POR_HORA;

/** Las claves públicas de la raíz, como van en claves-raiz.js. */
type Raices = readonly Readonly<{ algoritmo: string; id: string; publica: string }>[];

/** Con qué se firma y se comprueba; por omisión, la raíz y las retiradas de esta web, el entorno y la hora de ahora. */
export interface OpcionesDeFirma {
  readonly raices?: Raices;
  readonly retiradas?: readonly string[];
  readonly entorno?: Readonly<Record<string, string | undefined>>;
  readonly ahora?: Date;
  /** Los días que tiene que seguir valiendo la firma desde `ahora`; por omisión, los de DIAS_MINIMOS_DE_LA_FIRMA. */
  readonly margenDias?: number;
}

/** La web lleva raíz y no se puede firmar su manifiesto, o lo firmado no lo aceptaría el dispositivo. */
export class FirmaImposible extends Error {
  override name = 'FirmaImposible';
}

/** Un fallo de las claves o de la cadena, contado como FirmaImposible; cualquier otro error sigue su camino. */
function imposible(que: string, error: unknown): FirmaImposible {
  if (error instanceof FirmaRechazada) {
    return new FirmaImposible(`${que}: ${error.message} (motivo: ${error.motivo})`);
  }
  if (error instanceof ClavesInvalidas) {
    return new FirmaImposible(`${que}: ${error.message}`);
  }
  throw error;
}

/** Los días que vale la firma según la variable, o undefined si no se indica: hasta que caduque la clave diaria. */
function diasDeVigencia(texto: string | undefined): number | undefined {
  if (!texto?.trim()) {
    return undefined;
  }
  const dias = Number(texto);
  if (!Number.isSafeInteger(dias) || dias < DIAS_MINIMOS_DE_LA_VIGENCIA) {
    throw new FirmaImposible(
      `${VARIABLE_DE_LA_VIGENCIA} debe ser un número entero de días, de ${DIAS_MINIMOS_DE_LA_VIGENCIA} en adelante: ` +
        `la firma tiene que valer más que el margen de ${DIAS_MINIMOS_DE_LA_FIRMA} días con que se comprueba`,
    );
  }
  return dias;
}

/** La clave diaria y su certificado tal como llegan en la variable, con cada privada contrastada con su pública. */
function claveDiariaDelEntorno(texto: string) {
  let leido: unknown;
  try {
    leido = JSON.parse(texto);
  } catch {
    throw new FirmaImposible(`${VARIABLE_DE_LA_CLAVE_DIARIA} no es un JSON válido`);
  }
  const { formato, claves, certificado } = camposDe(leido);
  if (formato !== FORMATO_DEL_MANIFIESTO || certificado === undefined) {
    throw new FirmaImposible(
      `${VARIABLE_DE_LA_CLAVE_DIARIA} debe ser { formato: ${FORMATO_DEL_MANIFIESTO}, claves, certificado } (docs/firmas.md)`,
    );
  }
  try {
    return { claves: leerClaves(claves, COMBINACIONES.diaria, VARIABLE_DE_LA_CLAVE_DIARIA), certificado };
  } catch (error) {
    throw imposible(`${VARIABLE_DE_LA_CLAVE_DIARIA} no sirve`, error);
  }
}

/**
 * La clave diaria del entorno, con su certificado comprobado contra la raíz como lo comprobará el dispositivo: vigente,
 * sin retirar y de las mismas claves que traen las privadas. Avisa si al certificado le queda poco.
 */
function claveCertificada(
  texto: string,
  { raices, retiradas, ahora }: Required<Pick<OpcionesDeFirma, 'raices' | 'retiradas' | 'ahora'>>,
) {
  const { claves, certificado } = claveDiariaDelEntorno(texto);
  let certificada: ReturnType<typeof claveDiaria>;
  try {
    const delCertificado = comprobarSobre(certificado, {
      tipo: TIPOS.certificado,
      combinacion: COMBINACIONES.raiz,
      claves: clavesPublicas(raices, COMBINACIONES.raiz),
    });
    certificada = claveDiaria(delCertificado, ahora.getTime(), retiradas);
  } catch (error) {
    throw imposible('El certificado de la clave diaria no sirve para esta web', error);
  }
  const ids = new Set(certificada.claves.map(({ id }) => id));
  if (!publicasDe(claves).every(({ id }) => ids.has(id))) {
    throw new FirmaImposible(`El certificado de ${VARIABLE_DE_LA_CLAVE_DIARIA} no es el de sus claves`);
  }
  const restantes = Math.floor((certificada.hasta - ahora.getTime()) / MS_POR_DIA);
  if (restantes < DIAS_DE_AVISO) {
    console.warn(
      `Faro: al certificado de la clave diaria le quedan ${restantes} días; hay que renovarlo (docs/firmas.md).`,
    );
  }
  return { claves, certificado, desde: certificada.desde, hasta: certificada.hasta };
}

/**
 * Comprueba un manifiesto y su firma con la cadena del dispositivo, paso a paso y con noble: lo mismo que hará el
 * Worker del motor antes de usar nada.
 *
 * @param manifiesto - Los bytes del manifiesto publicado.
 * @param firma - Los bytes de su firma publicada.
 * @param paquete - La versión del paquete que espera la web.
 * @param opciones - La raíz, las retiradas y la hora; por omisión, las de esta web y la de ahora.
 * @throws {FirmaImposible} Si el dispositivo la rechazaría, con su motivo, o si caduca antes del margen.
 */
export function comprobarFirmaPublicada(
  manifiesto: Uint8Array,
  firma: Uint8Array,
  paquete: string,
  opciones: OpcionesDeFirma = {},
): void {
  const { raices = CLAVES_RAIZ, retiradas = CLAVES_DIARIAS_RETIRADAS, ahora = new Date() } = opciones;
  const margen = (opciones.margenDias ?? DIAS_MINIMOS_DE_LA_FIRMA) * MS_POR_DIA;
  try {
    const leida: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(firma));
    // Se comprueba dos veces con el código del dispositivo: como vale ahora y como valdrá al acabar el margen. Lo
    // segundo solo puede fallar por caducidad, de la declaración o del certificado.
    for (const momento of [ahora, new Date(ahora.getTime() + margen)]) {
      const pasos = cadenaDelManifiesto(manifiesto, leida, { paquete, raices, retiradas, ahora: momento });
      let paso = pasos.next();
      while (paso.done !== true) {
        paso = pasos.next(comprobarSobre(paso.value.sobre, paso.value.esperado));
      }
    }
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) {
      throw new FirmaImposible('El dispositivo rechazaría la firma del manifiesto: no es un JSON válido');
    }
    throw imposible('El dispositivo rechazaría la firma del manifiesto', error);
  }
}

/**
 * La firma del manifiesto de esta construcción, o null si la web no lleva raíz (no se firma ni se lee el entorno).
 *
 * @param manifiesto - Los bytes del manifiesto que se publica (manifiestoDelDispositivo).
 * @param paquete - La versión del paquete de datos que nombra.
 * @param opciones - La raíz, las retiradas, el entorno y la hora; por omisión, los de esta web y este proceso.
 * @returns Los bytes de firmas/manifiesto.firma.json, ya comprobados con la cadena del dispositivo.
 * @throws {FirmaImposible} Con raíz, si falta la clave diaria, no sirve o el dispositivo rechazaría lo firmado.
 */
export function firmarManifiesto(
  manifiesto: Uint8Array,
  paquete: string,
  opciones: OpcionesDeFirma = {},
): Uint8Array | null {
  const {
    raices = CLAVES_RAIZ,
    retiradas = CLAVES_DIARIAS_RETIRADAS,
    entorno = process.env,
    ahora = new Date(),
  } = opciones;
  if (raices.length === 0) {
    return null;
  }
  const texto = entorno[VARIABLE_DE_LA_CLAVE_DIARIA];
  if (!texto?.trim()) {
    throw new FirmaImposible(
      `Esta web lleva la raíz de las firmas (web/scripts/firmas/claves-raiz.js) y falta ${VARIABLE_DE_LA_CLAVE_DIARIA}: ` +
        'sin la clave diaria y su certificado no se construye, porque el dispositivo rechazaría la web (docs/firmas.md)',
    );
  }
  // Los días se leen antes que la clave: una vigencia que no vale se dice antes de tocar ninguna clave.
  const dias = diasDeVigencia(entorno[VARIABLE_DE_LA_VIGENCIA]);
  const { claves, certificado, desde, hasta } = claveCertificada(texto, { raices, retiradas, ahora });
  const caduca = dias === undefined ? hasta : Math.min(hasta, ahora.getTime() + dias * MS_POR_DIA);
  // La declaración empieza a valer antes de la hora de construir: un dispositivo con el reloj atrasado no rechaza por
  // «aún no vale» una web recién publicada. Nunca antes que el certificado, que el dispositivo exige que la contenga.
  const firmada = Math.max(desde, ahora.getTime() - HOLGURA_DEL_RELOJ_MS);
  const declaracion = firmar(
    TIPOS.manifiesto,
    contenidoFirmado({
      formato: FORMATO_DEL_MANIFIESTO,
      paquete,
      manifiesto: { bytes: manifiesto.length, sha256: huella(manifiesto) },
      firmada: fechaFirmada(new Date(firmada)),
      caduca: fechaFirmada(new Date(caduca)),
    }),
    claves,
  );
  const firma = enBytes({ formato: FORMATO_DEL_MANIFIESTO, certificado, declaracion });
  comprobarFirmaPublicada(manifiesto, firma, paquete, { raices, retiradas, ahora });
  return firma;
}

/**
 * Cuándo caduca una firma publicada, según su declaración. No comprueba nada: es para quien ya la ha comprobado.
 *
 * @param firma - Los bytes de firmas/manifiesto.firma.json.
 * @returns La fecha `caduca` de la declaración, en ISO 8601.
 */
export function caducidadDeLaFirma(firma: Uint8Array): string {
  const leida: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(firma));
  const contenido = Buffer.from(String(camposDe(camposDe(leida).declaracion).contenido), 'base64').toString('utf8');
  return String(camposDe(JSON.parse(contenido) as unknown).caduca);
}

/**
 * Lo que una web construida lleva en firmas/ para la lista FIRMAS del service worker: el manifiesto y, la última, su
 * firma, cada uno con su huella. Sin firma publicada, vacía: sin raíz, el service worker no guarda el manifiesto.
 *
 * @param web - La carpeta de la web construida.
 * @returns Los pares [ruta, SHA-256], o una lista vacía.
 */
export function firmasPublicadas(web: string): readonly (readonly [string, string])[] {
  if (!existsSync(join(web, FIRMA_PUBLICADA))) {
    return [];
  }
  return [MANIFIESTO_PUBLICADO, FIRMA_PUBLICADA].map((ruta) => [ruta, huella(readFileSync(join(web, ruta)))] as const);
}
