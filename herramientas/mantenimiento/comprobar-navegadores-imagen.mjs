// Sonda dentro de la imagen fijada. Comprueba la navegación HTTP y la señal del sistema.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { chromium, firefox, webkit } from 'playwright-core';

const MOTORES = { chromium, firefox, webkit };
const LOOPBACK = '127.0.0.1';
const HTTP_OK = 200;
const PLAZO_MS = 15_000;

async function probarMotor(nombre, motor, origen) {
  const navegador = await motor.launch({ headless: true, timeout: PLAZO_MS });
  try {
    const pagina = await navegador.newPage();
    const respuesta = await pagina.goto(origen, { timeout: PLAZO_MS });
    assert.equal(respuesta?.status(), HTTP_OK, `${nombre} debe alcanzar el servidor de loopback`);
    assert.equal(
      await pagina.evaluate(() => navigator.onLine),
      true,
      `${nombre} debe ver la interfaz activa mediante navigator.onLine`,
    );
    console.log(`${nombre}: HTTP de loopback y navigator.onLine activos.`);
  } finally {
    await navegador.close();
  }
}

export async function comprobarNavegadores(motores = MOTORES) {
  const servidor = createServer((_peticion, respuesta) => {
    respuesta.writeHead(HTTP_OK, { 'content-type': 'text/html; charset=utf-8' });
    respuesta.end('<!doctype html><title>Sonda local</title>');
  });
  const escucha = once(servidor, 'listening');
  servidor.listen(0, LOOPBACK);
  try {
    await escucha;
    const origen = `http://${LOOPBACK}:${servidor.address().port}/`;
    for (const [nombre, motor] of Object.entries(motores)) {
      await probarMotor(nombre, motor, origen);
    }
  } finally {
    if (servidor.listening) {
      await new Promise((resolver) => servidor.close(resolver));
    }
  }
}

export function comprobarVersion(version) {
  assert.equal(version, '1.64.0', 'La versión instalada no corresponde a la imagen fijada');
}

if (import.meta.main) {
  comprobarVersion(JSON.parse(readFileSync('node_modules/playwright-core/package.json', 'utf8')).version);
  await comprobarNavegadores();
}
