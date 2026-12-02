import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { identificadoresLimitePortal } from '../../src/plataforma/cloudflare/limite-portal.ts';
import { identificadoresLimiteRecorrido } from '../../src/plataforma/cloudflare/limite-recorrido.ts';
import { huellaLimitePortalV1 } from '../ayudas/limite-antiguo.ts';

const VENTANA = 900_000;
const EPOCA = 4;
const SECRETO = 'secreto-sintetico-distinto-de-al-menos-32-bytes';
const RUTA = process.env.FARO_S3_MODULO_PORTAL ?? '../../src/plataforma/cloudflare/limite-portal.ts';

test('portal conserva las cuotas de la ventana antigua sin mezclar el propósito del recorrido', async () => {
  const portal = await import(RUTA);
  const identificar = Reflect.get(portal, 'identificadoresLimitePortal');
  assert.equal(typeof identificar, 'function', 'Falta la identificación continua del portal');
  const peticion = new Request('https://ejemplo.invalid/', {
    headers: { 'cf-connecting-ip': '2001:db8:12:34::1' },
  });
  const instante = VENTANA * EPOCA;
  const legadoAnterior = await huellaLimitePortalV1(peticion, SECRETO, instante - 1);
  const legadoActual = await huellaLimitePortalV1(peticion, SECRETO, instante);
  const actual = await identificar(peticion, SECRETO, instante);
  assert.deepEqual(actual.anteriores, [legadoActual, legadoAnterior]);
  assert.notEqual(actual.clave, (await identificadoresLimiteRecorrido(peticion, SECRETO, instante)).clave);
  assert.doesNotMatch(JSON.stringify(actual), /2001:db8/);
});

function vectorDelLimite() {
  const cuarteto = (proposito: string, red: string) =>
    [EPOCA, EPOCA - 1, EPOCA + 1, EPOCA - 2].map((periodo) => `faro/limite-recorrido/${proposito}:${periodo}:${red}`);
  const [actual, ...vecinos] = cuarteto('v3', '192.0.2.1');
  const [prefijo, ...anterioresPrefijo] = cuarteto('v3-prefijo', '192.0.2.0/24');
  assert.ok(actual && prefijo);
  return {
    clave: actual,
    recientes: [...vecinos, 'faro/limite-recorrido/v2:192.0.2.1'],
    anteriores: [EPOCA, EPOCA - 1].map((periodo) => `faro/limite-recorrido/v1:${periodo}:192.0.2.1`),
    prefijo: { clave: prefijo, recientes: anterioresPrefijo },
  };
}

function huellasDelVector(firmar: (mensaje: string) => string) {
  const { clave, recientes, anteriores, prefijo } = vectorDelLimite();
  return {
    clave: firmar(clave),
    recientes: recientes.map(firmar),
    anteriores: anteriores.map(firmar),
    prefijo: { clave: firmar(prefijo.clave), recientes: prefijo.recientes.map(firmar) },
  };
}

test('cada límite importa la clave una vez y conserva todos sus identificadores históricos', async (t) => {
  const peticion = new Request('https://ejemplo.invalid/', { headers: { 'cf-connecting-ip': '192.0.2.1' } });
  const ahora = VENTANA * EPOCA;
  const hmac = (mensaje: string) => createHmac('sha256', SECRETO).update(mensaje).digest('hex');
  const importaciones = t.mock.method(crypto.subtle, 'importKey', crypto.subtle.importKey.bind(crypto.subtle));
  assert.deepEqual(await identificadoresLimiteRecorrido(peticion, SECRETO, ahora), huellasDelVector(hmac));
  assert.equal(importaciones.mock.callCount(), 1);
  importaciones.mock.resetCalls();
  assert.deepEqual(
    await identificadoresLimitePortal(peticion, SECRETO, ahora),
    huellasDelVector((mensaje) => hmac(`faro/acceso-portal/v1:${hmac(mensaje)}`)),
  );
  assert.equal(importaciones.mock.callCount(), 1);
});
