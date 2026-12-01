// El lanzador sella los destinos no locales antes de permitir que Node compruebe la topología.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

const LOOPBACK = '127.0.0.1';
const SALTO_RESERVADO = '192.0.2.1';
const RESOLUTORES_LOCALES = new Set([LOOPBACK, '127.0.0.11']);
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
  assert.equal(filas.length, 2, 'Se requieren la subred privada y una ruta por defecto');
  const rutas = filas.map((fila) => {
    const [interfaz, red, salto, indicadores, , , , prefijo] = fila.trim().split(/\s+/);
    return {
      interfaz,
      red: ipv4DeRuta(red),
      salto: ipv4DeRuta(salto),
      indicadores,
      mascara: ipv4DeRuta(prefijo),
    };
  });
  assert.deepEqual(
    rutas.find(({ red }) => red === 0),
    { interfaz: 'eth0', red: 0, salto: direccion(SALTO_RESERVADO), indicadores: '0003', mascara: 0 },
    'La única ruta por defecto debe anunciar el salto reservado por eth0',
  );
  assert.equal(unica.nombre, 'eth0', 'La interfaz privada debe ser eth0');
  assert.deepEqual(
    rutas.find(({ red }) => red !== 0),
    { interfaz: unica.nombre, red: destino, salto: 0, indicadores: '0001', mascara },
    'La otra ruta debe ser la subred privada conectada',
  );
  const resolutores = [...resolv.matchAll(/^\s*nameserver\s+(\S+)/gm)].map(([, ip]) => ip);
  assert.ok(
    resolutores.length > 0 && resolutores.every((ip) => RESOLUTORES_LOCALES.has(ip)),
    'El contenedor solo debe declarar resolutores de loopback',
  );
}

if (import.meta.main) {
  comprobarPuente(
    networkInterfaces(),
    readFileSync('/proc/net/route', 'utf8'),
    readFileSync('/etc/resolv.conf', 'utf8'),
  );
}
