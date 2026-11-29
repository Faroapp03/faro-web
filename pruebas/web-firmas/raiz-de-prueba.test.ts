// La raíz de prueba (herramientas/firmas/raiz-de-prueba.ts) y el margen mínimo de una firma: una cadena efímera con la
// que quien no publica (calidad, pruebas, servidor local) construye una web firmada sin la clave diaria real. La
// construcción solo la usa si el entorno la trae; el código del dispositivo la acepta con esa raíz y con ninguna otra;
// y ni la construcción ni el cotejo admiten una firma que caduque antes del margen.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  caducidadDeLaFirma,
  comprobarFirmaPublicada,
  DIAS_MINIMOS_DE_LA_FIRMA,
  FirmaImposible,
  firmarManifiesto,
  VARIABLE_DE_LA_CLAVE_DIARIA,
  VARIABLE_DE_LA_VIGENCIA,
} from '../../herramientas/firmas/firmar-manifiesto.ts';
import {
  entornoConRaizDePrueba,
  entornoParaConstruirSinPublicar,
  ponerRaizDePrueba,
  RaizDePruebaInvalida,
  raizDeLaConstruccion,
  VARIABLE_DE_LA_RAIZ_DE_PRUEBA,
} from '../../herramientas/firmas/raiz-de-prueba.ts';
import { enBytes } from '../../herramientas/web/manifiesto-del-dispositivo.ts';
import { CLAVES_RAIZ } from '../../web/scripts/firmas/claves-raiz.js';
import { FirmaRechazada, huella } from '../../web/scripts/firmas/firmas.js';
import { comprobarManifiestoNativo } from '../../web/scripts/firmas/nativa.js';

const ORDEN = fileURLToPath(new URL('../../herramientas/firmas/raiz-de-prueba.ts', import.meta.url));
const CLAVES_DE_LA_WEB = fileURLToPath(new URL('../../web/scripts/firmas/claves-raiz.js', import.meta.url));
const PAQUETE = 'p1';
const MS_POR_DIA = 86_400_000;
const MS_POR_SEGUNDO = 1000;
const SALIDA_DE_LA_ORDEN = 7;
const manifiesto = enBytes({
  formato: 1,
  paquete: PAQUETE,
  archivos: { 'motor/entrada.js': huella(new TextEncoder().encode('motor')), 'inicio.html': huella(enBytes('<html>')) },
});
const entorno = entornoConRaizDePrueba();
const { raices } = raizDeLaConstruccion(entorno);

function rechazada(motivo: string) {
  return (error: unknown) => error instanceof FirmaRechazada && error.motivo === motivo;
}
function imposible(patron: RegExp) {
  return (error: unknown) => error instanceof FirmaImposible && patron.test(error.message);
}
function carpeta(t: TestContext): string {
  const ruta = mkdtempSync(join(tmpdir(), 'faro-raiz-de-prueba-'));
  t.after(() => rmSync(ruta, { recursive: true, force: true }));
  return ruta;
}

test('la construcción usa la raíz de las fuentes salvo que el entorno traiga una de prueba bien formada', () => {
  assert.deepEqual(raizDeLaConstruccion({}), { raices: CLAVES_RAIZ, dePrueba: false });
  assert.deepEqual(raizDeLaConstruccion({ [VARIABLE_DE_LA_RAIZ_DE_PRUEBA]: ' ' }).dePrueba, false);
  const dePrueba = raizDeLaConstruccion(entorno);
  assert.equal(dePrueba.dePrueba, true);
  assert.deepEqual(
    dePrueba.raices.map(({ algoritmo }) => algoritmo),
    ['ed25519', 'slh-dsa-shake-192s'],
  );
  assert.deepEqual(dePrueba.raices, JSON.parse(entorno[VARIABLE_DE_LA_RAIZ_DE_PRUEBA] ?? ''));
  for (const valor of ['{', '[]', JSON.stringify(dePrueba.raices.slice(0, 1)), '[{"algoritmo":"ed25519"}]']) {
    assert.throws(() => raizDeLaConstruccion({ [VARIABLE_DE_LA_RAIZ_DE_PRUEBA]: valor }), RaizDePruebaInvalida, valor);
  }
});

test('la raíz de prueba sustituye la declaración de claves-raiz.js de la candidata, y solo si conserva su forma', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const web = carpeta(t);
  mkdirSync(join(web, 'scripts/firmas'), { recursive: true });
  const copia = join(web, 'scripts/firmas/claves-raiz.js');
  writeFileSync(copia, readFileSync(CLAVES_DE_LA_WEB));
  ponerRaizDePrueba(web, raices);
  const cargada = (await import(pathToFileURL(copia).href)) as typeof import('../../web/scripts/firmas/claves-raiz.js');
  assert.deepEqual(cargada.CLAVES_RAIZ, raices);
  assert.ok(Object.isFrozen(cargada.CLAVES_RAIZ) && cargada.CLAVES_RAIZ.every((clave) => Object.isFrozen(clave)));
  assert.deepEqual(cargada.CLAVES_DIARIAS_RETIRADAS, []);
  // Con la raíz ya puesta, la declaración sigue teniendo su forma: se puede volver a sustituir.
  ponerRaizDePrueba(web, raices);
  writeFileSync(copia, 'export const CLAVES_RAIZ = Object.freeze([]);\n');
  assert.throws(() => ponerRaizDePrueba(web, raices), RaizDePruebaInvalida);
});

test('lo firmado con la cadena de prueba lo acepta el dispositivo con esa raíz y con ninguna otra', async () => {
  const firma = firmarManifiesto(manifiesto, PAQUETE, { raices, entorno });
  assert.ok(firma);
  const leida: unknown = JSON.parse(new TextDecoder().decode(firma));
  const archivos = await comprobarManifiestoNativo(manifiesto, leida, { paquete: PAQUETE, raices });
  assert.deepEqual([...archivos.keys()], ['motor/entrada.js', 'inicio.html']);
  // Con la raíz de las fuentes no vale: si la llevan, es otra raíz; si no, no hay ninguna.
  const conLaDeLasFuentes = CLAVES_RAIZ.length > 0 ? 'clave-desconocida' : 'sin-raiz';
  await assert.rejects(
    comprobarManifiestoNativo(manifiesto, leida, { paquete: PAQUETE }),
    rechazada(conLaDeLasFuentes),
  );
  const otra = raizDeLaConstruccion(entornoConRaizDePrueba()).raices;
  await assert.rejects(
    comprobarManifiestoNativo(manifiesto, leida, { paquete: PAQUETE, raices: otra }),
    rechazada('clave-desconocida'),
  );
  assert.throws(
    () => firmarManifiesto(manifiesto, PAQUETE, { raices: otra, entorno }),
    imposible(/clave-desconocida/u),
  );
});

test('quien construye sin publicar recibe una cadena de prueba solo si le hace falta', () => {
  // Si las fuentes no llevan raíz no hace falta firmar, salvo que se pida siempre; si la llevan, siempre hace falta.
  const sinPedirla = Object.keys(entornoParaConstruirSinPublicar({})).sort();
  assert.deepEqual(
    sinPedirla,
    CLAVES_RAIZ.length > 0 ? [VARIABLE_DE_LA_CLAVE_DIARIA, VARIABLE_DE_LA_RAIZ_DE_PRUEBA] : [],
  );
  const pedida = entornoParaConstruirSinPublicar({}, true);
  assert.deepEqual(Object.keys(pedida).sort(), [VARIABLE_DE_LA_CLAVE_DIARIA, VARIABLE_DE_LA_RAIZ_DE_PRUEBA]);
  assert.notEqual(pedida[VARIABLE_DE_LA_RAIZ_DE_PRUEBA], entorno[VARIABLE_DE_LA_RAIZ_DE_PRUEBA]);
  // Solo se respeta una cadena de prueba completa: la raíz de prueba con su clave.
  assert.deepEqual(entornoParaConstruirSinPublicar(entorno, true), {});
  assert.deepEqual(entornoParaConstruirSinPublicar(pedida, true), {});
});

test('quien construye sin publicar nunca firma con la clave diaria que traiga el entorno', () => {
  // Una clave diaria sin raíz de prueba es la de lo publicado: la cadena nueva la sustituye, con su raíz.
  const real = '{"formato":1,"claves":"la clave diaria de lo publicado"}';
  for (const heredado of [
    { [VARIABLE_DE_LA_CLAVE_DIARIA]: real },
    { [VARIABLE_DE_LA_CLAVE_DIARIA]: real, [VARIABLE_DE_LA_RAIZ_DE_PRUEBA]: ' ' },
    { [VARIABLE_DE_LA_RAIZ_DE_PRUEBA]: entorno[VARIABLE_DE_LA_RAIZ_DE_PRUEBA] },
  ]) {
    const construccion = { ...heredado, ...entornoParaConstruirSinPublicar(heredado, true) };
    assert.notEqual(construccion[VARIABLE_DE_LA_CLAVE_DIARIA], real);
    const { raices: deLaCadena, dePrueba } = raizDeLaConstruccion(construccion);
    assert.equal(dePrueba, true);
    // Lo que firma esa construcción es de la cadena de prueba: vale con su raíz.
    const firma = firmarManifiesto(manifiesto, PAQUETE, { raices: deLaCadena, entorno: construccion });
    assert.ok(firma);
    comprobarFirmaPublicada(manifiesto, firma, PAQUETE, { raices: deLaCadena });
  }
});

test('ni se firma ni se admite una firma que caduque antes del margen', () => {
  const ahora = new Date();
  const con = (dias: number) => ({ raices, ahora, entorno: { ...entorno, [VARIABLE_DE_LA_VIGENCIA]: `${dias}` } });
  // Con los días del margen o menos la firma caducaría antes de acabarlo: se dice al leer la variable, con su mínimo.
  for (const dias of [1, DIAS_MINIMOS_DE_LA_FIRMA - 1, DIAS_MINIMOS_DE_LA_FIRMA]) {
    assert.throws(
      () => firmarManifiesto(manifiesto, PAQUETE, con(dias)),
      imposible(/FARO_FIRMA_DIARIA_DIAS.*de 4 en adelante/u),
      `${dias} días`,
    );
  }
  const justa = firmarManifiesto(manifiesto, PAQUETE, con(DIAS_MINIMOS_DE_LA_FIRMA + 1));
  assert.ok(justa);
  assert.equal(
    Date.parse(caducidadDeLaFirma(justa)),
    Math.floor(ahora.getTime() / MS_POR_SEGUNDO) * MS_POR_SEGUNDO + (DIAS_MINIMOS_DE_LA_FIRMA + 1) * MS_POR_DIA,
  );
  // Dos días después le queda menos que el margen: el cotejo de un artefacto ya construido la rechaza.
  const despues = new Date(ahora.getTime() + 2 * MS_POR_DIA);
  assert.throws(
    () => comprobarFirmaPublicada(manifiesto, justa, PAQUETE, { raices, ahora: despues }),
    imposible(/caducada/u),
  );
  comprobarFirmaPublicada(manifiesto, justa, PAQUETE, { raices, ahora: despues, margenDias: 1 });
});

test('la orden ejecuta otra con la cadena de prueba en su entorno y devuelve su salida', () => {
  const ver = `process.stdout.write(String(Boolean(process.env.${VARIABLE_DE_LA_RAIZ_DE_PRUEBA} && process.env.${VARIABLE_DE_LA_CLAVE_DIARIA})))`;
  const lanzar = (...argumentos: string[]) =>
    spawnSync(process.execPath, [ORDEN, ...argumentos], { encoding: 'utf8', env: { PATH: process.env.PATH } });
  const siempre = lanzar('--siempre', process.execPath, '-e', ver);
  assert.equal(siempre.status, 0, siempre.stderr);
  assert.equal(siempre.stdout, 'true');
  // Sin raíz en las fuentes y sin pedirlo, la orden se ejecuta tal cual.
  assert.equal(lanzar(process.execPath, '-e', ver).stdout, String(CLAVES_RAIZ.length > 0));
  assert.equal(lanzar('--', process.execPath, '-e', `process.exit(${SALIDA_DE_LA_ORDEN})`).status, SALIDA_DE_LA_ORDEN);
  assert.equal(lanzar().status, 1);
});
