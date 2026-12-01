import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  comprobarNavegadores,
  comprobarVersion,
} from '../../herramientas/mantenimiento/comprobar-navegadores-imagen.mjs';
import { comprobarPuente } from '../../herramientas/mantenimiento/comprobar-red-navegadores.mjs';

const HTTP_OK = 200;
const VERSION_FIJADA = '1.64.0';
const ROLES = ['chromium', 'firefox', 'webkit'];
const SUBRED = 'eth0 000011AC 00000000 0001 0 0 0 0000FFFF 0 0 0';
const CABECERA_RUTAS = 'Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT';
const RUTA_ANUNCIADA = 'eth0 00000000 010200C0 0003 0 0 0 00000000 0 0 0';
const TABLA = `${CABECERA_RUTAS}\n${SUBRED}\n${RUTA_ANUNCIADA}\n`;
const DNS = '# Resolver local\nnameserver 127.0.0.11\n';
const INTERFACES = {
  lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', internal: true, family: 'IPv4' }],
  eth0: [{ address: '172.17.0.2', netmask: '255.255.0.0', internal: false, family: 'IPv4' }],
};

test('la sonda comprueba versión, puente y una navegación de loopback en los tres motores', async () => {
  comprobarVersion(VERSION_FIJADA);
  comprobarPuente(INTERFACES, TABLA, DNS);
  comprobarPuente(INTERFACES, `${CABECERA_RUTAS}\n${RUTA_ANUNCIADA}\n${SUBRED}\n`, DNS);
  const cerrados = [];
  await comprobarNavegadores(motoresDoble(cerrados));
  assert.deepEqual(cerrados, ROLES);
});

function motoresDoble(cerrados, offline, roto) {
  return Object.fromEntries(
    ROLES.map((motor) => [
      motor,
      {
        async launch() {
          if (motor === roto) {
            throw new Error('El motor no arrancó');
          }
          return {
            async newPage() {
              return {
                async goto(entrada) {
                  assert.equal(new URL(entrada).hostname, '127.0.0.1');
                  const respuesta = await fetch(entrada);
                  assert.equal(respuesta.status, HTTP_OK);
                  assert.match(await respuesta.text(), /Sonda local/);
                  return { status: () => respuesta.status };
                },
                async evaluate() {
                  return motor !== offline;
                },
              };
            },
            async close() {
              cerrados.push(motor);
            },
          };
        },
      },
    ]),
  );
}

test('la sonda rechaza versión ajena, motor roto y un motor que sigue offline con HTTP local 200', async () => {
  assert.throws(() => comprobarVersion('1.63.0'), /versión instalada/);
  const cerrados = [];
  await assert.rejects(comprobarNavegadores(motoresDoble(cerrados, 'firefox')), /firefox.*navigator\.onLine/);
  assert.deepEqual(cerrados, ['chromium', 'firefox']);
  const previos = [];
  await assert.rejects(comprobarNavegadores(motoresDoble(previos, undefined, 'webkit')), /no arrancó/);
  assert.deepEqual(previos, ['chromium', 'firefox']);
});

test('la sonda falla si falta la interfaz, no hay ruta anunciada, hay IPv6 u otro salto o DNS', () => {
  assert.throws(() => comprobarPuente({ lo: INTERFACES.lo }, TABLA, DNS), /una sola dirección/);
  const ipv6 = { address: 'fe80::2', internal: false, family: 'IPv6' };
  const doblePila = { ...INTERFACES, eth0: [...INTERFACES.eth0, ipv6] };
  assert.throws(() => comprobarPuente(doblePila, TABLA, DNS), /una sola dirección/);
  assert.throws(() => comprobarPuente(INTERFACES, `${CABECERA_RUTAS}\n${SUBRED}\n`, DNS), /ruta por defecto/);
  assert.throws(() => comprobarPuente(INTERFACES, `${TABLA}${SUBRED}\n`, DNS), /ruta por defecto/);
  const otroSalto = TABLA.replace('010200C0', '010011AC');
  assert.throws(() => comprobarPuente(INTERFACES, otroSalto, DNS), /salto reservado/);
  assert.throws(() => comprobarPuente(INTERFACES, TABLA.replace('eth0', 'eth1'), DNS), /subred privada conectada/);
  assert.throws(() => comprobarPuente(INTERFACES, TABLA, 'nameserver 192.0.2.1'), /resolutores de loopback/);
});

const guion = fileURLToPath(new URL('../../herramientas/mantenimiento/navegadores-en-imagen.sh', import.meta.url));
const LARGO_ID = 64;
const ID_RED = 'a'.repeat(LARGO_ID);
const ID_CONTENEDOR = 'b'.repeat(LARGO_ID);
const ESTADO_PRUEBA_FALLIDA = 42;
const PID = '1234';
const SELLO_SUDO = ['sudo', '-n', '/usr/bin/nsenter', '--target', PID, '--net', '--', '/usr/sbin/ip', '-4'];
const POLITICA =
  '50:\tfrom all to 127.0.0.0/8 lookup local\n100:\tfrom all prohibit\n32766:\tfrom all lookup main\n32767:\tfrom all lookup default';
const PERMISOS_PRIVADOS = 0o700;

function conDocker(accion) {
  const raiz = mkdtempSync(join(tmpdir(), 'faro-docker-'));
  try {
    const bin = join(raiz, 'bin');
    const runner = join(raiz, 'runner');
    mkdirSync(bin);
    mkdirSync(runner);
    const docker = join(bin, 'docker');
    const llamadas = join(raiz, 'llamadas');
    const nombre = join(raiz, 'nombre');
    const trazado = `const fs = require('node:fs');
const args = process.argv.slice(2);
const trazar = (a) => fs.appendFileSync(${JSON.stringify(llamadas)}, JSON.stringify(a)+'\\n');
const nombre = () => fs.readFileSync(${JSON.stringify(nombre)}, 'utf8');
`;
    writeFileSync(
      docker,
      `#!${process.execPath}
${trazado}
trazar(args);
if (args[0]==='image') process.exit(process.env.DOBLE_IMAGEN === 'falta' ? 1 : 0);
if (args[0]==='network' && args[1]==='create') {
  fs.writeFileSync(${JSON.stringify(nombre)},args.at(-1)); console.log(${JSON.stringify(ID_RED)});
}
if (args[0]==='network' && args[1]==='inspect') {
  if (args[3].includes('.Options')) console.log('bridge true false ' + (process.env.DOBLE_RED || 'isolated') + ' ' + nombre() + ' 0');
  else console.log(nombre());
}
if (args[0]==='container' && args[1]==='inspect') {
  const propietario = process.env.DOBLE_PROPIETARIO || nombre();
  if (args[3].includes('.State.Pid')) {
    console.log([${JSON.stringify(PID)}, 'true', propietario, 1, process.env.DOBLE_RED_CONTENEDOR || ${JSON.stringify(ID_RED)}].join(' '));
  } else console.log(propietario);
}
if (args[0]==='create') {
  fs.writeFileSync(args[args.indexOf('--cidfile')+1], ${JSON.stringify(ID_CONTENEDOR)});
  console.log(${JSON.stringify(ID_CONTENEDOR)});
}
if (args[0]==='logs') {
  fs.statSync(require('node:path').join(${JSON.stringify(runner)}, nombre(), 'red-lista'));
}
if (args[0]==='wait') console.log(process.env.DOBLE_ESTADO || '0');
`,
    );
    const sudo = join(bin, 'sudo');
    writeFileSync(
      sudo,
      `#!${process.execPath}
${trazado}
trazar(['sudo', ...args]);
if (process.env.DOBLE_SUDO === 'falla') process.exit(1);
if (args.at(-1)==='show') console.log(process.env.DOBLE_POLITICA || ${JSON.stringify(POLITICA)});
if (args.at(-2)==='get') process.exit(process.env.DOBLE_RUTA === 'admitida' ? 0 : 2);
`,
    );
    chmodSync(docker, PERMISOS_PRIVADOS);
    chmodSync(sudo, PERMISOS_PRIVADOS);
    function ejecutar(argumentos, cambios = {}) {
      const resultado = spawnSync('bash', [guion, ...argumentos], {
        env: {
          PATH: `${bin}:${process.env.PATH}`,
          RUNNER_TEMP: runner,
          GITHUB_WORKSPACE: raiz,
          FARO_NODE_IMAGEN: process.execPath,
          TOKEN_AJENO: 'variable ajena',
          ...cambios,
        },
        encoding: 'utf8',
      });
      return { resultado, llamadas: readFileSync(llamadas, 'utf8').trim().split('\n').map(JSON.parse) };
    }
    accion(ejecutar);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
}

test('la envoltura sella el puente interno en el namespace correcto antes de ejecutar el contenedor', () => {
  conDocker((ejecutar) => {
    const { resultado, llamadas } = ejecutar(['--test', 'ejemplo.test.mjs']);
    assert.equal(resultado.status, 0, resultado.stderr);
    const crear = llamadas.find(([tipo, orden]) => tipo === 'network' && orden === 'create');
    assert.ok(crear.includes('--internal') && crear.includes('--driver=bridge') && crear.includes('--ipv6=false'));
    assert.ok(crear.includes('com.docker.network.bridge.gateway_mode_ipv4=isolated'));
    assert.match(crear.at(-1), /^contenedor-navegador\.[A-Za-z0-9]+$/);
    const ejecuciones = llamadas.filter(([tipo]) => tipo === 'create');
    assert.equal(ejecuciones.length, 1);
    const [args] = ejecuciones;
    assert.equal(args[args.indexOf('--network') + 1], ID_RED);
    for (const bandera of ['--pull=never', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--dns=127.0.0.1']) {
      assert.ok(args.includes(bandera), bandera);
    }
    assert.ok(args.includes('net.ipv6.conf.all.disable_ipv6=1'));
    assert.ok(args.includes('--user') && args.includes('--init'));
    const entrada = args[args.indexOf('--entrypoint') + 1];
    const espera = args[args.indexOf('-c') + 1];
    assert.equal(entrada, '/bin/bash');
    assert.match(espera, /\[\[ -f "\$1" \]\][\s\S]*comprobar-red-navegadores\.mjs[\s\S]*exec "\$@"/);
    const sellado = llamadas.filter(([tipo]) => tipo === 'sudo');
    assert.deepEqual(sellado, [
      [...SELLO_SUDO, 'rule', 'add', 'priority', '50', 'to', '127.0.0.0/8', 'lookup', 'local'],
      [...SELLO_SUDO, 'rule', 'add', 'priority', '100', 'type', 'prohibit'],
      [...SELLO_SUDO, 'rule', 'del', 'priority', '0'],
      [...SELLO_SUDO, 'route', 'add', 'default', 'via', '192.0.2.1', 'dev', 'eth0', 'onlink'],
      [...SELLO_SUDO, 'rule', 'show'],
      [...SELLO_SUDO, 'route', 'get', '192.0.2.2'],
    ]);
    const indice = (tipo) => llamadas.findIndex(([primero]) => primero === tipo);
    assert.ok(indice('start') < indice('sudo') && indice('sudo') < indice('logs') && indice('logs') < indice('wait'));
    const montajesNecesarios = 3;
    assert.equal(args.filter((a) => a === '--mount').length, montajesNecesarios);
    assert.deepEqual(args.slice(-2), ['--test', 'ejemplo.test.mjs']);
    assert.ok(!args.some((a) => /docker\.sock|TOKEN_AJENO|^(-p|--publish(?:=|$)|--privileged|--cap-add)/.test(a)));
    assert.ok(llamadas.some((args) => JSON.stringify(args) === JSON.stringify(['rm', '-f', ID_CONTENEDOR])));
    assert.deepEqual(llamadas.at(-1), ['network', 'rm', ID_RED]);
  });
});

test('la envoltura no abre una red que Docker no confirma y preserva el estado al limpiar', () => {
  conDocker((ejecutar) => {
    const { resultado, llamadas } = ejecutar(['--test'], { DOBLE_RED: 'nat' });
    assert.equal(resultado.status, 1);
    assert.match(resultado.stderr, /puente interno aislado/);
    assert.ok(!llamadas.some(([tipo]) => tipo === 'create'));
    assert.deepEqual(llamadas.at(-1), ['network', 'rm', ID_RED]);
  });
  conDocker((ejecutar) => {
    const { resultado, llamadas } = ejecutar(['--test'], {
      DOBLE_ESTADO: String(ESTADO_PRUEBA_FALLIDA),
    });
    assert.equal(resultado.status, ESTADO_PRUEBA_FALLIDA);
    assert.ok(llamadas.some(([tipo]) => tipo === 'rm'));
    assert.deepEqual(llamadas.at(-1), ['network', 'rm', ID_RED]);
  });
});

test('la envoltura no suelta las pruebas si la red, el propietario o el bloqueo kernel no se confirman', () => {
  const hastaLeerReglas = 5;
  for (const [cambios, error, llamadasSudo] of [
    [{ DOBLE_PROPIETARIO: 'ajeno' }, /espacio de red/, 0],
    [{ DOBLE_RED_CONTENEDOR: ID_CONTENEDOR }, /espacio de red/, 0],
    [{ DOBLE_SUDO: 'falla' }, null, 1],
    [
      { DOBLE_POLITICA: POLITICA.replace('100:\tfrom all prohibit\n', '') },
      /bloquea todo destino externo/,
      hastaLeerReglas,
    ],
    [{ DOBLE_POLITICA: POLITICA.replace('100:', '40000:') }, /bloquea todo destino externo/, hastaLeerReglas],
    [{ DOBLE_RUTA: 'admitida' }, /bloquea todo destino externo/, hastaLeerReglas + 1],
  ]) {
    conDocker((ejecutar) => {
      const { resultado, llamadas } = ejecutar(['--test'], cambios);
      assert.equal(resultado.status, 1);
      if (error) {
        assert.match(resultado.stderr, error);
      }
      assert.equal(llamadas.filter(([tipo]) => tipo === 'sudo').length, llamadasSudo);
      assert.ok(!llamadas.some(([tipo]) => tipo === 'logs' || tipo === 'wait'));
      assert.equal(
        llamadas.some(([tipo]) => tipo === 'rm'),
        !cambios.DOBLE_PROPIETARIO,
      );
      assert.deepEqual(llamadas.at(-1), ['network', 'rm', ID_RED]);
    });
  }
});

test('preparar descarga solo si falta y pasa la sonda por el mismo puente', () => {
  for (const estado of ['falta', 'presente']) {
    conDocker((ejecutar) => {
      const { resultado, llamadas } = ejecutar(['--preparar'], { DOBLE_IMAGEN: estado });
      assert.equal(resultado.status, 0, resultado.stderr);
      const pulls = llamadas.filter(([tipo]) => tipo === 'pull');
      assert.equal(pulls.length, estado === 'falta' ? 1 : 0);
      assert.equal(
        llamadas.find(([tipo]) => tipo === 'create').at(-1),
        'herramientas/mantenimiento/comprobar-navegadores-imagen.mjs',
      );
      const huellas = llamadas.flat().flatMap((v) => v.match(/sha256:[a-f0-9]{64}/g) ?? []);
      assert.equal(new Set(huellas).size, 1);
    });
  }
});
