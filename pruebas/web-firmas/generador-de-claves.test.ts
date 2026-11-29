// El generador de claves (herramientas/firmas/generar-claves.ts) con claves efímeras en una carpeta temporal: lo que
// escribe y con qué permisos, que no sobrescribe, que no cuenta ninguna privada, y que lo generado lo acepta quien lo
// va a leer: la raíz y el certificado de la clave diaria, el código del dispositivo; las claves MCP, el firmador del
// servidor, cuyas respuestas pasan después la verificación del dispositivo.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { GeneracionImposible, generar } from '../../herramientas/firmas/generar-claves.ts';
import {
  clavesDeFirmaDe,
  crearFirmadorMcp,
  firmarResultado,
  sobreDeLaRespuesta,
  TIPO_RESPUESTA_MCP,
} from '../../src/api/mcp/firma-de-respuesta.ts';
import {
  COMBINACIONES,
  clavesPublicas,
  comprobarSobre,
  FirmaRechazada,
  TIPOS,
} from '../../web/scripts/firmas/firmas.js';
import { claveDiaria } from '../../web/scripts/firmas/manifiesto-firmado.js';
import { comprobarSobreNativo } from '../../web/scripts/firmas/nativa.js';

const ORDEN = fileURLToPath(new URL('../../herramientas/firmas/generar-claves.ts', import.meta.url));
const PERMISOS = 0o777;
const SOLO_SU_DUENO = 0o600;
const CARPETA_RESERVADA = 0o700;
const CARPETA_ABIERTA = 0o755;
const MS_POR_DIA = 86_400_000;
const DIAS = 30;

interface Privada {
  algoritmo: string;
  publica: string;
  privada: string;
}

function carpeta(t: TestContext): string {
  const ruta = mkdtempSync(join(tmpdir(), 'faro-claves-'));
  t.after(() => rmSync(ruta, { recursive: true, force: true }));
  return ruta;
}

function leer(ruta: string): unknown {
  return JSON.parse(readFileSync(ruta, 'utf8'));
}

function rechazada(motivo: string) {
  return (error: unknown) => error instanceof FirmaRechazada && error.motivo === motivo;
}

function permisos(ruta: string): number {
  return statSync(ruta).mode & PERMISOS;
}

test('la raíz se escribe en archivos separados, con 700 y 600, sin contar privadas y sin sobrescribir', async (t) => {
  const destino = join(carpeta(t), 'raiz');
  const generado = await generar('raiz', destino);
  assert.deepEqual(readdirSync(destino).sort(), ['raiz.privada.json', 'raiz.publica.json']);
  assert.equal(permisos(destino), CARPETA_RESERVADA);
  for (const archivo of generado.archivos) {
    assert.equal(permisos(join(destino, archivo)), SOLO_SU_DUENO, archivo);
  }
  const publico = readFileSync(join(destino, 'raiz.publica.json'), 'utf8');
  assert.deepEqual(JSON.parse(publico), generado.claves);
  assert.deepEqual(
    clavesPublicas(generado.claves, COMBINACIONES.raiz).map(({ algoritmo }) => algoritmo),
    ['ed25519', 'slh-dsa-shake-192s'],
  );
  const privado = readFileSync(join(destino, 'raiz.privada.json'), 'utf8');
  const { claves } = JSON.parse(privado) as { claves: Privada[] };
  assert.equal(claves.length, COMBINACIONES.raiz.length);
  for (const { privada } of claves) {
    assert.ok(privada.length > 0 && !JSON.stringify(generado).includes(privada) && !publico.includes(privada));
  }
  await assert.rejects(generar('raiz', destino), GeneracionImposible);
  assert.equal(readFileSync(join(destino, 'raiz.privada.json'), 'utf8'), privado);
  assert.equal(readFileSync(join(destino, 'raiz.publica.json'), 'utf8'), publico);
  const abierta = join(carpeta(t), 'abierta');
  mkdirSync(abierta);
  chmodSync(abierta, CARPETA_ABIERTA);
  await assert.rejects(generar('raiz', abierta), GeneracionImposible);
  assert.deepEqual(readdirSync(abierta), []);
  assert.equal(permisos(abierta), CARPETA_ABIERTA);
});

test('la clave diaria lleva el certificado de su raíz con su caducidad, y el dispositivo lo lee', async (t) => {
  const base = carpeta(t);
  const raiz = await generar('raiz', join(base, 'raiz'));
  const ahora = new Date('2026-11-29T10:00:00Z');
  const opciones = { raiz: join(base, 'raiz', 'raiz.privada.json'), dias: DIAS, ahora };
  const diaria = await generar('diaria', join(base, 'diaria'), opciones);
  assert.deepEqual(diaria.certificado, {
    valida_desde: '2026-11-29T10:00:00Z',
    caduca: '2026-12-29T10:00:00Z',
    raiz: raiz.claves.map(({ id }) => id),
  });
  const privado = leer(join(base, 'diaria', 'diaria.privada.json')) as { claves: Privada[]; certificado: unknown };
  const publico = leer(join(base, 'diaria', 'diaria.publica.json')) as { claves: unknown; certificado: unknown };
  assert.deepEqual(publico.certificado, privado.certificado);
  assert.deepEqual(publico.claves, diaria.claves);
  assert.ok(!JSON.stringify(publico).includes('privada'));
  const esperado = {
    tipo: TIPOS.certificado,
    combinacion: COMBINACIONES.raiz,
    claves: clavesPublicas(raiz.claves, COMBINACIONES.raiz),
  };
  const bytes = comprobarSobre(privado.certificado, esperado);
  assert.deepEqual(await comprobarSobreNativo(privado.certificado, esperado), bytes);
  const { claves, desde, hasta } = claveDiaria(bytes, ahora.getTime(), []);
  assert.deepEqual(
    claves.map(({ id }) => id),
    diaria.claves.map(({ id }) => id),
  );
  assert.equal(hasta - desde, DIAS * MS_POR_DIA);
  assert.throws(() => claveDiaria(bytes, hasta, []), rechazada('caducada'));
  assert.throws(() => claveDiaria(bytes, ahora.getTime(), [diaria.claves[1]?.id ?? '']), rechazada('retirada'));
  const otra = await generar('raiz', join(base, 'otra'));
  const deOtra = { ...esperado, claves: clavesPublicas(otra.claves, COMBINACIONES.raiz) };
  assert.throws(() => comprobarSobre(privado.certificado, deOtra), rechazada('clave-desconocida'));
  await assert.rejects(generar('diaria', join(base, 'sin-raiz')), GeneracionImposible);
  await assert.rejects(generar('diaria', join(base, 'diaria'), opciones), GeneracionImposible);
});

test('las claves MCP son el valor de FARO_FIRMA_MCP_CLAVES y sus respuestas pasan la verificación', async (t) => {
  const destino = join(carpeta(t), 'mcp');
  const generado = await generar('mcp', destino);
  const claves = clavesDeFirmaDe(readFileSync(join(destino, 'mcp.privada.json'), 'utf8'));
  assert.ok(claves);
  const firmador = await crearFirmadorMcp(claves);
  assert.deepEqual(
    firmador.ids,
    generado.claves.map(({ id }) => id),
  );
  const resultado = await firmarResultado({ content: [{ type: 'text', text: 'España 🧭' }] }, firmador);
  const sobre = sobreDeLaRespuesta(resultado);
  assert.ok(sobre);
  const esperado = {
    tipo: TIPO_RESPUESTA_MCP,
    combinacion: COMBINACIONES.diaria,
    claves: clavesPublicas(leer(join(destino, 'mcp.publica.json')), COMBINACIONES.diaria),
  };
  assert.equal(
    new TextDecoder().decode(comprobarSobre(sobre, esperado)),
    '{"content":[{"text":"España 🧭","type":"text"}]}',
  );
  await comprobarSobreNativo(sobre, esperado);
  const cambiado = sobreDeLaRespuesta({ ...resultado, content: [] });
  assert.ok(cambiado);
  assert.throws(() => comprobarSobre(cambiado, esperado), rechazada('firma-no-valida'));
  await assert.rejects(comprobarSobreNativo(cambiado, esperado), rechazada('firma-no-valida'));
  assert.throws(() => comprobarSobre(sobre, { ...esperado, tipo: TIPOS.manifiesto }), rechazada('tipo'));
});

test('la orden imprime solo las públicas y sus ids, y sale con error sin escribir si ya hay claves', (t) => {
  const destino = join(carpeta(t), 'orden');
  const primera = spawnSync(process.execPath, [ORDEN, 'raiz', '--destino', destino], { encoding: 'utf8' });
  assert.equal(primera.status, 0, primera.stderr);
  const { claves } = leer(join(destino, 'raiz.privada.json')) as { claves: Privada[] };
  for (const { privada } of claves) {
    assert.ok(!primera.stdout.includes(privada) && !primera.stderr.includes(privada));
  }
  assert.deepEqual(
    (JSON.parse(primera.stdout) as { claves: unknown }).claves,
    leer(join(destino, 'raiz.publica.json')),
  );
  const repetida = spawnSync(process.execPath, [ORDEN, 'raiz', '--destino', destino], { encoding: 'utf8' });
  assert.equal(repetida.status, 1);
  assert.match(repetida.stderr, /no se sobrescribe ninguna clave/u);
  assert.equal(repetida.stdout, '');
  const sinRaiz = spawnSync(process.execPath, [ORDEN, 'diaria', '--destino', join(destino, 'x')], { encoding: 'utf8' });
  assert.equal(sinRaiz.status, 1);
  assert.match(sinRaiz.stderr, /--raiz/u);
});
