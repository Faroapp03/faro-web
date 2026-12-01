// Sonda dentro de la imagen fijada. Comprueba el puente y una navegación HTTP por loopback.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { chromium, firefox, webkit } from 'playwright-core';

const MOTORES = { chromium, firefox, webkit };
const LOOPBACK = '127.0.0.1';
const RESOLUTORES_LOCALES = new Set([LOOPBACK, '127.0.0.11']);
const HTTP_OK = 200;
const PLAZO_MS = 15_000;
const HEX_IPV4 = /^[0-9a-f]{8}$/i;
const OCTETO_PRIVADO_10 = 10;
const OCTETO_PRIVADO_172 = 172;
const INICIO_RANGO_172 = 16;
const FIN_RANGO_172 = 31;
const OCTETO_PRIVADO_192 = 192;
const SEGUNDO_OCTETO_192 = 168;

function esPrivada([primero, segundo]) {
  return (
    primero === OCTETO_PRIVADO_10 ||
    (primero === OCTETO_PRIVADO_172 && segundo >= INICIO_RANGO_172 && segundo <= FIN_RANGO_172) ||
    (primero === OCTETO_PRIVADO_192 && segundo === SEGUNDO_OCTETO_192)
  );
}

function direccion(texto) {
  return Buffer.from(texto.split('.').map(Number)).readUInt32BE();
}

function ipv4DeRuta(texto) {
  assert.match(texto ?? '', HEX_IPV4, 'Una ruta de la sonda no tiene una dirección IPv4 válida');
  return Buffer.from(texto, 'hex').readUInt32LE();
}

export function comprobarPuente(interfaces, tabla, resolv) {
  const direcciones = Object.entries(interfaces).flatMap(([nombre, filas]) =>
    filas.filter((fila) => !fila.internal).map((fila) => ({ nombre, ...fila })),
  );
  assert.equal(direcciones.length, 1, 'Hace falta una sola dirección fuera de loopback y ninguna IPv6');
  const [unica] = direcciones;
  assert.equal(unica.family, 'IPv4', 'La interfaz privada debe ser IPv4');
  assert.ok(esPrivada(unica.address.split('.').map(Number)), 'La interfaz IPv4 debe tener una dirección privada');
  const mascara = direccion(unica.netmask);
  const destino = (direccion(unica.address) & mascara) >>> 0;
  assert.ok(mascara !== 0 && destino !== 0, 'La interfaz debe pertenecer a una subred privada concreta');
  const filas = tabla.trim().split('\n').slice(1);
  assert.equal(filas.length, 1, 'Hace falta una sola ruta IPv4 conectada y ninguna ruta por defecto');
  const [interfaz, red, salto, , , , , prefijo] = filas[0].trim().split(/\s+/);
  assert.equal(interfaz, unica.nombre, 'La ruta debe pertenecer a la interfaz privada');
  assert.equal(ipv4DeRuta(red), destino, 'La única ruta debe ser la subred conectada');
  assert.equal(ipv4DeRuta(salto), 0, 'La ruta privada no debe tener puerta de enlace');
  assert.equal(ipv4DeRuta(prefijo), mascara, 'La ruta privada debe usar el mismo prefijo que la interfaz');
  const resolutores = [...resolv.matchAll(/^\s*nameserver\s+(\S+)/gm)].map(([, ip]) => ip);
  assert.ok(
    resolutores.length > 0 && resolutores.every((ip) => RESOLUTORES_LOCALES.has(ip)),
    'El contenedor solo debe declarar resolutores de loopback',
  );
}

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
  comprobarPuente(
    networkInterfaces(),
    readFileSync('/proc/net/route', 'utf8'),
    readFileSync('/etc/resolv.conf', 'utf8'),
  );
  await comprobarNavegadores();
}
