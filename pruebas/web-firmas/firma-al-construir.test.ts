// La firma del manifiesto de punta a punta, con claves efímeras: la orden real genera una raíz y una clave diaria de
// prueba, las públicas de esa raíz se ponen en una copia de claves-raiz.js que sustituye a la de la web en todo lo que
// carga esta prueba, la construcción firma con la clave diaria (firmarManifiesto, con la raíz que lee de esa copia) y
// el código real del dispositivo decide: manifiesto-firmado.js y nativa.js, con Web Crypto y con noble, y el Worker
// real del motor (motor-local/worker.js), que no carga nada si la firma falta o algo no cuadra.
// Nada de lo que comprueba firmas se importa antes de registrar la sustitución: por eso se cargan con import().
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, type TestContext, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AlmacenDePrueba, usarAlmacen } from './almacen-de-prueba.ts';

type PeticionAlMotor = import('../../web/scripts/motor-local/worker.js').PeticionAlMotor;
interface Publica {
  algoritmo: string;
  id: string;
  publica: string;
}
interface Generado {
  claves: Publica[];
  certificado?: { valida_desde: string; caduca: string };
}
interface SobreLeido {
  contenido: string;
  firmas: { algoritmo: string; clave: string; firma: string }[];
}
interface FirmaLeida {
  formato: number;
  certificado: SobreLeido;
  declaracion: SobreLeido;
}

const ORDEN = fileURLToPath(new URL('../../herramientas/firmas/generar-claves.ts', import.meta.url));
const CLAVES_DE_LA_WEB = new URL('../../web/scripts/firmas/claves-raiz.js', import.meta.url);
const MOTOR = new URL('../../web/motor/src/plataforma/navegador/motor.js', import.meta.url).href;
const DOBLE = new URL('./motor-del-worker-doble.ts', import.meta.url).href;
const SONDA = new URL('../../web/motor/copia-comprobada.json', import.meta.url).href;
const MANIFIESTO = new URL('../../web/firmas/manifiesto.json', import.meta.url).href;
const FIRMA = new URL('../../web/firmas/manifiesto.firma.json', import.meta.url).href;
const DEL_MOTOR = new URL('../../web/motor/src/plataforma/navegador/motor.js', import.meta.url).href;
/** Lo que contesta fetch en un caso: cada dirección con sus bytes. */
type Servidos = [url: string, bytes: Uint8Array][];
const PAQUETE = 'p1';
const RUTA_DEL_MOTOR = 'motor/src/plataforma/navegador/motor.js';
const DIAS = 30;
const SEMANA = 7;
const MS_POR_DIA = 86_400_000;
const MS_POR_SEGUNDO = 1000;
const DIEZ_MINUTOS_MS = 600_000;
const HORA_MS = 3_600_000;
/** Días que lleva en uso el certificado cuando se publica la web del caso del reloj. */
const DIAS_EN_USO = 3;
/** Un atraso del reloj que cabe en la holgura de 24 horas de la firma, y otro que no. */
const HORAS_DE_ATRASO_ADMITIDO = 23;
const HORAS_DE_ATRASO_EXCESIVO = 25;
const CORRECTO = 200;
const NO_ENCONTRADO = 404;

const temporal = mkdtempSync(join(tmpdir(), 'faro-firma-al-construir-'));
after(() => rmSync(temporal, { recursive: true, force: true }));

/** Ejecuta la orden real del generador y devuelve lo que imprime: solo públicas. */
function generarCon(...argumentos: string[]): Generado {
  const resultado = spawnSync(process.execPath, [ORDEN, ...argumentos], { encoding: 'utf8' });
  assert.equal(resultado.status, 0, resultado.stderr);
  return JSON.parse(resultado.stdout) as Generado;
}

const raiz = generarCon('raiz', '--destino', join(temporal, 'raiz'));
const ARCHIVO_DE_LA_RAIZ = join(temporal, 'raiz', 'raiz.privada.json');
const diaria = generarCon(
  'diaria',
  '--destino',
  join(temporal, 'diaria'),
  '--raiz',
  ARCHIVO_DE_LA_RAIZ,
  '--dias',
  `${DIAS}`,
);

// La copia de claves-raiz.js con las públicas de la raíz de prueba: el archivo real, con su lista rellenada.
const original = readFileSync(CLAVES_DE_LA_WEB, 'utf8');
// La declaración se sustituye entera, esté vacía o lleve ya la raíz de Faro: aquí solo vale la raíz de esta prueba.
const conRaiz = original.replace(
  /^export const CLAVES_RAIZ = \[[^;]*\];$/mu,
  `export const CLAVES_RAIZ = ${JSON.stringify(raiz.claves)};`,
);
assert.notEqual(conRaiz, original, 'claves-raiz.js conserva la forma escrita de su declaración');
const copia = join(temporal, 'claves-raiz.js');
writeFileSync(copia, conRaiz);
registerHooks({
  resolve(spec, contexto, siguiente) {
    if (spec === MOTOR) {
      return { url: DOBLE, shortCircuit: true };
    }
    const resuelto = siguiente(spec, contexto);
    return resuelto.url === CLAVES_DE_LA_WEB.href ? { ...resuelto, url: pathToFileURL(copia).href } : resuelto;
  },
});

const { FirmaImposible, firmarManifiesto, VARIABLE_DE_LA_CLAVE_DIARIA, VARIABLE_DE_LA_VIGENCIA } = await import(
  '../../herramientas/firmas/firmar-manifiesto.ts'
);
const { enBytes } = await import('../../herramientas/web/manifiesto-del-dispositivo.ts');
const { CLAVES_RAIZ } = await import('../../web/scripts/firmas/claves-raiz.js');
const { FirmaRechazada, huella } = await import('../../web/scripts/firmas/firmas.js');
const { comprobarManifiestoNativo, verificadorNativo } = await import('../../web/scripts/firmas/nativa.js');
const { claves: motoresCreados } = await import('./motor-del-worker-doble.ts');

const texto = new TextEncoder();
const motor = texto.encode('export const motor = 1;\n');
const datos = texto.encode('{"dato":"España 🧭"}');
const archivosDe = (delMotor: Uint8Array) => ({
  formato: 1,
  paquete: PAQUETE,
  archivos: { [RUTA_DEL_MOTOR]: huella(delMotor), [`paquete/${PAQUETE}/datos.json`]: huella(datos) },
});
const manifiesto = enBytes(archivosDe(motor));
const entorno = {
  [VARIABLE_DE_LA_CLAVE_DIARIA]: readFileSync(join(temporal, 'diaria', 'diaria.privada.json'), 'utf8'),
};
const caducidad = Date.parse(diaria.certificado?.caduca ?? '');

function rechazada(motivo: string) {
  return (error: unknown) => error instanceof FirmaRechazada && error.motivo === motivo;
}
function imposible(patron: RegExp) {
  return (error: unknown) => error instanceof FirmaImposible && patron.test(error.message);
}
/** La firma que publica la construcción, leída como la lee el dispositivo. */
function firmada(opciones: Parameters<typeof firmarManifiesto>[2] = { entorno }): FirmaLeida {
  const bytes = firmarManifiesto(manifiesto, PAQUETE, opciones);
  assert.ok(bytes);
  return JSON.parse(new TextDecoder().decode(bytes)) as FirmaLeida;
}
/** El mismo base64 con su primer byte cambiado. */
function conUnByteCambiado(base64: string): string {
  const bytes = Buffer.from(base64, 'base64');
  bytes[0] = (bytes[0] ?? 0) ^ 1;
  return bytes.toString('base64');
}
function contenidoDe(sobre: SobreLeido): Record<string, unknown> {
  return JSON.parse(Buffer.from(sobre.contenido, 'base64').toString('utf8')) as Record<string, unknown>;
}

test('con la raíz en la web, la construcción firma con la clave diaria y el dispositivo acepta el manifiesto', async () => {
  assert.deepEqual(CLAVES_RAIZ, raiz.claves);
  const firma = firmada();
  const esperados = [RUTA_DEL_MOTOR, `paquete/${PAQUETE}/datos.json`];
  const nativo = verificadorNativo();
  assert.deepEqual(
    [...(await comprobarManifiestoNativo(manifiesto, firma, { paquete: PAQUETE }, nativo)).keys()],
    esperados,
  );
  assert.equal(nativo.implementaciones.get('ed25519'), 'nativa');
  assert.equal(nativo.implementaciones.get('slh-dsa-shake-192s'), 'noble');
  const soloNoble = verificadorNativo(null);
  assert.deepEqual(
    [...(await comprobarManifiestoNativo(manifiesto, firma, { paquete: PAQUETE }, soloNoble)).keys()],
    esperados,
  );
  assert.deepEqual([...new Set(soloNoble.implementaciones.values())], ['noble']);
  assert.deepEqual(
    firma.declaracion.firmas.map(({ algoritmo, clave }) => ({ algoritmo, clave })),
    diaria.claves.map(({ algoritmo, id }) => ({ algoritmo, clave: id })),
  );
  assert.deepEqual(
    firma.certificado.firmas.map(({ clave }) => clave),
    raiz.claves.map(({ id }) => id),
  );
  const declaracion = contenidoDe(firma.declaracion);
  assert.deepEqual(declaracion.manifiesto, { bytes: manifiesto.length, sha256: huella(manifiesto) });
  assert.equal(declaracion.paquete, PAQUETE);
  assert.equal(
    declaracion.caduca,
    diaria.certificado?.caduca,
    'sin días indicados, vale hasta que caduca la clave diaria',
  );
  const ahora = new Date();
  const corta = contenidoDe(
    firmada({ entorno: { ...entorno, [VARIABLE_DE_LA_VIGENCIA]: `${SEMANA}` }, ahora }).declaracion,
  );
  assert.equal(
    Date.parse(String(corta.caduca)),
    Math.floor(ahora.getTime() / MS_POR_SEGUNDO) * MS_POR_SEGUNDO + SEMANA * MS_POR_DIA,
  );
});

test('con raíz y sin clave diaria la construcción falla y lo dice; sin raíz ni firma ni lee el entorno', () => {
  const sinClave = () => firmarManifiesto(manifiesto, PAQUETE, { entorno: {} });
  assert.throws(sinClave, imposible(/claves-raiz\.js.*FARO_FIRMA_DIARIA/u));
  for (const [valor, patron] of [
    [' ', /falta/u],
    ['{', /JSON/u],
    ['{}', /formato/u],
  ] as const) {
    assert.throws(
      () => firmarManifiesto(manifiesto, PAQUETE, { entorno: { FARO_FIRMA_DIARIA: valor } }),
      imposible(patron),
    );
  }
  assert.throws(
    () => firmarManifiesto(manifiesto, PAQUETE, { entorno: { ...entorno, [VARIABLE_DE_LA_VIGENCIA]: '0' } }),
    imposible(/FARO_FIRMA_DIARIA_DIAS/u),
  );
  const trampa = new Proxy<Record<string, string | undefined>>(
    {},
    {
      get() {
        throw new Error('sin raíz no se lee el entorno');
      },
    },
  );
  assert.equal(firmarManifiesto(manifiesto, PAQUETE, { raices: [], entorno: trampa }), null);
});

test('la construcción no firma con una clave caducada, retirada, de otra raíz o con el certificado de otra', () => {
  const tarde = new Date(caducidad);
  assert.throws(() => firmarManifiesto(manifiesto, PAQUETE, { entorno, ahora: tarde }), imposible(/caducada/u));
  const [retirada] = diaria.claves;
  assert.ok(retirada);
  assert.throws(
    () => firmarManifiesto(manifiesto, PAQUETE, { entorno, retiradas: [retirada.id] }),
    imposible(/retirada/u),
  );
  const otraRaiz = generarCon('raiz', '--destino', join(temporal, 'otra-raiz'));
  assert.throws(
    () => firmarManifiesto(manifiesto, PAQUETE, { entorno, raices: otraRaiz.claves }),
    imposible(/clave-desconocida/u),
  );
  generarCon('diaria', '--destino', join(temporal, 'otra-diaria'), '--raiz', ARCHIVO_DE_LA_RAIZ);
  const propia = JSON.parse(entorno.FARO_FIRMA_DIARIA) as { claves: { privada: string }[] };
  const ajena = JSON.parse(readFileSync(join(temporal, 'otra-diaria', 'diaria.privada.json'), 'utf8')) as object;
  const mezclada = { FARO_FIRMA_DIARIA: JSON.stringify({ ...ajena, claves: propia.claves }) };
  assert.throws(
    () => firmarManifiesto(manifiesto, PAQUETE, { entorno: mezclada }),
    (error: unknown) =>
      imposible(/no es el de sus claves/u)(error) &&
      propia.claves.every(({ privada }) => !(error as Error).message.includes(privada)),
  );
});

test('el dispositivo rechaza firma alterada, certificado caducado, clave retirada, una sola firma y manifiesto cambiado', async () => {
  const firma = firmada();
  const opciones = { paquete: PAQUETE };
  await comprobarManifiestoNativo(manifiesto, firma, opciones);
  for (const sobre of ['declaracion', 'certificado'] as const) {
    for (const indice of [0, 1]) {
      const alterada = structuredClone(firma);
      const una = alterada[sobre].firmas[indice];
      assert.ok(una);
      una.firma = conUnByteCambiado(una.firma);
      await assert.rejects(comprobarManifiestoNativo(manifiesto, alterada, opciones), rechazada('firma-no-valida'));
      await assert.rejects(
        comprobarManifiestoNativo(manifiesto, alterada, opciones, verificadorNativo(null)),
        rechazada('firma-no-valida'),
      );
      const sola = structuredClone(firma);
      sola[sobre].firmas.splice(indice, 1);
      await assert.rejects(comprobarManifiestoNativo(manifiesto, sola, opciones), rechazada('combinacion'));
    }
  }
  const caducado = { ...opciones, ahora: new Date(caducidad) };
  await assert.rejects(comprobarManifiestoNativo(manifiesto, firma, caducado), rechazada('caducada'));
  for (const { id } of diaria.claves) {
    const retirada = { ...opciones, retiradas: [id] };
    await assert.rejects(comprobarManifiestoNativo(manifiesto, firma, retirada), rechazada('retirada'));
  }
  const cambiado = enBytes(archivosDe(texto.encode('export const motor = 2;\n')));
  await assert.rejects(comprobarManifiestoNativo(cambiado, firma, opciones), rechazada('alterado'));
  await assert.rejects(comprobarManifiestoNativo(manifiesto, firma, { paquete: 'p2' }), rechazada('otra-version'));
  const atrasado = { ...opciones, ahora: new Date(Date.now() - DIEZ_MINUTOS_MS) };
  await assert.rejects(comprobarManifiestoNativo(manifiesto, firma, atrasado), rechazada('fuera-de-vigencia'));
  const semana = firmada({ entorno: { ...entorno, [VARIABLE_DE_LA_VIGENCIA]: `${SEMANA}` } });
  const despues = { ...opciones, ahora: new Date(Date.now() + (SEMANA + 1) * MS_POR_DIA) };
  await assert.rejects(comprobarManifiestoNativo(manifiesto, semana, despues), rechazada('caducada'));
});

/** Pone los globales de un Worker mientras dura la prueba; `servidos` es lo que contesta fetch, por dirección. */
function comoUnWorker(t: TestContext, servidos: Map<string, Uint8Array>) {
  const nombres = ['addEventListener', 'postMessage', 'fetch'];
  const anteriores = nombres.map((nombre) => Object.getOwnPropertyDescriptor(globalThis, nombre));
  const warn = console.warn;
  const estado: {
    responder?: (evento: { data: PeticionAlMotor }) => Promise<void>;
    enviados: unknown[];
    avisos: unknown[];
    pedidas: string[];
  } = { enviados: [], avisos: [], pedidas: [] };
  t.after(() => {
    console.warn = warn;
    for (const [indice, nombre] of nombres.entries()) {
      const descriptor = anteriores[indice];
      if (descriptor) {
        Object.defineProperty(globalThis, nombre, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, nombre);
      }
    }
  });
  Reflect.set(globalThis, 'addEventListener', (_tipo: string, oyente: NonNullable<typeof estado.responder>) => {
    estado.responder = oyente;
  });
  Reflect.set(globalThis, 'postMessage', (mensaje: unknown) => estado.enviados.push(mensaje));
  Reflect.set(globalThis, 'fetch', async (direccion: unknown) => {
    const url = String(direccion);
    estado.pedidas.push(url);
    if (url === SONDA) {
      return Response.json({ version: 'v1', noCoincide: false });
    }
    const bytes = servidos.get(url);
    return bytes ? new Response(new Uint8Array(bytes)) : new Response(null, { status: NO_ENCONTRADO });
  });
  console.warn = (...argumentos: unknown[]) => {
    estado.avisos.push(...argumentos);
  };
  return estado;
}

/** El Worker real, cargado con los globales de la prueba: `preguntar` sirve unos archivos y le hace una petición. */
async function workerReal(t: TestContext) {
  usarAlmacen(t, new AlmacenDePrueba());
  const servidos = new Map<string, Uint8Array>();
  const estado = comoUnWorker(t, servidos);
  await import('../../web/scripts/motor-local/worker.js');
  const { responder } = estado;
  assert.ok(responder);
  let id = 0;
  const preguntar = async (archivos: Servidos) => {
    servidos.clear();
    for (const [url, bytes] of archivos) {
      servidos.set(url, bytes);
    }
    estado.enviados.length = 0;
    estado.avisos.length = 0;
    estado.pedidas.length = 0;
    id += 1;
    const peticion = { id, paquete: `https://faro.example/paquete/${PAQUETE}/`, completo: true };
    const salud = { url: 'https://faro.example/api/salud', method: 'GET', headers: [], body: null };
    await responder({ data: { ...peticion, ...salud } });
    const respuesta = estado.enviados.find(
      (enviado) => typeof enviado === 'object' && enviado !== null && 'id' in enviado,
    );
    const rechazo = estado.avisos.find((aviso) => aviso instanceof FirmaRechazada);
    return { id, respuesta, motivo: rechazo instanceof FirmaRechazada ? rechazo.motivo : undefined };
  };
  return { estado, preguntar };
}

/** Lo que el Worker tiene que rechazar: qué se sirve en cada caso y con qué motivo, si es de las firmas. */
function casosDeRechazo(bytesDeLaFirma: Uint8Array): [caso: string, archivos: Servidos, motivo: string | undefined][] {
  const firma = JSON.parse(new TextDecoder().decode(bytesDeLaFirma)) as FirmaLeida;
  const [primera] = firma.declaracion.firmas;
  assert.ok(primera);
  primera.firma = conUnByteCambiado(primera.firma);
  const cambiado = enBytes(archivosDe(texto.encode('export const motor = 2;\n')));
  const bien: Servidos = [
    [MANIFIESTO, manifiesto],
    [FIRMA, bytesDeLaFirma],
    [DEL_MOTOR, motor],
  ];
  return [
    [
      'publicación sin firma',
      [
        [MANIFIESTO, manifiesto],
        [DEL_MOTOR, motor],
      ],
      undefined,
    ],
    [
      'firma alterada',
      [
        [MANIFIESTO, manifiesto],
        [FIRMA, enBytes(firma)],
        [DEL_MOTOR, motor],
      ],
      'firma-no-valida',
    ],
    ['manifiesto cambiado tras firmar', [[MANIFIESTO, cambiado], ...bien.slice(1)], 'alterado'],
    ['motor que no es el firmado', [...bien.slice(0, 2), [DEL_MOTOR, datos]], 'alterado'],
  ];
}

test('el Worker real del motor usa la web firmada y no carga nada si la firma falta o algo no cuadra', async (t) => {
  const bytesDeLaFirma = firmarManifiesto(manifiesto, PAQUETE, { entorno });
  assert.ok(bytesDeLaFirma);
  const { estado, preguntar } = await workerReal(t);
  for (const [caso, archivos, motivo] of casosDeRechazo(bytesDeLaFirma)) {
    const { id, respuesta, motivo: visto } = await preguntar(archivos);
    assert.deepEqual(respuesta, { id, fallo: true }, caso);
    assert.equal(visto, motivo, caso);
    assert.ok(estado.pedidas.includes(MANIFIESTO) && estado.pedidas.includes(FIRMA), caso);
    assert.equal(motoresCreados.length, 0, `${caso}: no se crea ningún motor`);
  }
  const { respuesta } = await preguntar([
    [MANIFIESTO, manifiesto],
    [FIRMA, bytesDeLaFirma],
    [DEL_MOTOR, motor],
  ]);
  assert.ok(typeof respuesta === 'object' && respuesta !== null && 'status' in respuesta);
  assert.equal(respuesta.status, CORRECTO);
  assert.equal(motoresCreados.length, 1);
  assert.deepEqual(
    estado.enviados.filter((enviado) => typeof enviado === 'object' && enviado !== null && 'fase' in enviado),
    [{ fase: 'comprobado' }, { fase: 'motor' }, { fase: 'datos' }],
  );
});

test('la firma empieza a valer un día antes de construirse, nunca antes que su certificado', async () => {
  const desde = Date.parse(diaria.certificado?.valida_desde ?? '');
  // Con el certificado ya en uso, la web se publica tres días después de emitirlo.
  const ahora = new Date(desde + DIAS_EN_USO * MS_POR_DIA);
  const firma = firmada({ entorno, ahora });
  assert.equal(Date.parse(String(contenidoDe(firma.declaracion).firmada)), ahora.getTime() - MS_POR_DIA);
  // Un dispositivo con el reloj 23 horas atrasado acepta la web recién publicada.
  const atrasado = { paquete: PAQUETE, ahora: new Date(ahora.getTime() - HORAS_DE_ATRASO_ADMITIDO * HORA_MS) };
  await comprobarManifiestoNativo(manifiesto, firma, atrasado);
  // Con más atraso que esa holgura la rechaza, y el motivo nombra el reloj del dispositivo.
  const muyAtrasado = { paquete: PAQUETE, ahora: new Date(ahora.getTime() - HORAS_DE_ATRASO_EXCESIVO * HORA_MS) };
  await assert.rejects(
    comprobarManifiestoNativo(manifiesto, firma, muyAtrasado),
    (error: unknown) =>
      error instanceof FirmaRechazada &&
      error.motivo === 'fuera-de-vigencia' &&
      /aún no vale.*reloj de este dispositivo marca/u.test(error.message),
  );
  // Con un certificado de menos de un día, la firma empieza con él: el dispositivo exige que lo contenga.
  const reciente = firmada({ entorno, ahora: new Date(desde + HORA_MS) });
  assert.equal(Date.parse(String(contenidoDe(reciente.declaracion).firmada)), desde);
});
