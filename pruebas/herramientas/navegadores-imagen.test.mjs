import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const original = fileURLToPath(
  new URL('../../herramientas/mantenimiento/comprobar-navegadores-imagen.mjs', import.meta.url),
);
function preparar(version, fallo) {
  const raiz = mkdtempSync(join(tmpdir(), 'faro-imagen-'));
  const herramientas = join(raiz, 'herramientas/mantenimiento');
  const paquete = join(raiz, 'node_modules/playwright-core');
  for (const p of [herramientas, paquete]) {
    mkdirSync(p, { recursive: true });
  }
  copyFileSync(original, join(herramientas, 'comprobar-navegadores-imagen.mjs'));
  writeFileSync(join(paquete, 'package.json'), JSON.stringify({ version, type: 'module', exports: './index.js' }));
  writeFileSync(
    join(paquete, 'index.js'),
    `import {appendFileSync} from 'node:fs';
    function motor(n) { return { async launch() { if (n === ${JSON.stringify(fallo)}) throw Error('motor fallido');
      return {async close(){appendFileSync(${JSON.stringify(join(raiz, 'cerrados'))}, n+'\\n')}} } } }
    export const chromium=motor('chromium'), firefox=motor('firefox'), webkit=motor('webkit');`,
  );
  const ejecutar = () =>
    spawnSync(process.execPath, [join(herramientas, 'comprobar-navegadores-imagen.mjs')], {
      cwd: raiz,
      env: { PATH: process.env.PATH },
      encoding: 'utf8',
    });
  return { raiz, ejecutar, limpiar: () => rmSync(raiz, { recursive: true, force: true }) };
}
test('la sonda comprueba y cierra los tres motores', () => {
  const f = preparar('1.64.0', '');
  try {
    const r = f.ejecutar();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(join(f.raiz, 'cerrados'), 'utf8'), 'chromium\nfirefox\nwebkit\n');
  } finally {
    f.limpiar();
  }
});
for (const [version, fallo] of [
  ['1.63.0', ''],
  ['1.64.0', 'webkit'],
]) {
  test(`falla cerrado con versión ${version} y fallo ${fallo || 'ninguno'}`, () => {
    const f = preparar(version, fallo);
    try {
      assert.notEqual(f.ejecutar().status, 0);
    } finally {
      f.limpiar();
    }
  });
}

test('la envoltura solo monta checkout, temporal y Node y conserva el aislamiento de red', () => {
  const raiz = mkdtempSync(join(tmpdir(), 'faro-docker-'));
  try {
    const bin = join(raiz, 'bin');
    const runner = join(raiz, 'runner');
    mkdirSync(bin);
    mkdirSync(runner);
    const docker = join(bin, 'docker');
    writeFileSync(docker, '#!/bin/sh\nprintf "%s\\n" "$@" > "$REGISTRO_DOCKER"\n');
    const permisosPrivados = 0o700;
    chmodSync(docker, permisosPrivados);
    const archivo = join(raiz, 'argumentos');
    const guion = fileURLToPath(new URL('../../herramientas/mantenimiento/navegadores-en-imagen.sh', import.meta.url));
    const r = spawnSync('bash', [guion, '--test', 'ejemplo.test.mjs'], {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        RUNNER_TEMP: runner,
        GITHUB_WORKSPACE: raiz,
        REGISTRO_DOCKER: archivo,
        FARO_NODE_IMAGEN: process.execPath,
      },
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    const args = readFileSync(archivo, 'utf8').trim().split('\n');
    for (const bandera of ['--pull=never', '--network=none', '--cap-drop=ALL', '--security-opt=no-new-privileges']) {
      assert.ok(args.includes(bandera), bandera);
    }
    assert.ok(args.includes('--user'));
    const montajesNecesarios = 3;
    assert.equal(args.filter((a) => a === '--mount').length, montajesNecesarios);
    assert.ok(args.includes('--test'));
    assert.ok(args.includes('ejemplo.test.mjs'));
    assert.ok(args.includes('/ms-playwright') === false);
    assert.ok(!args.some((a) => a.includes('docker.sock')));
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test('preparar descarga solo si falta y ejecuta la sonda sin red', () => {
  const raiz = mkdtempSync(join(tmpdir(), 'faro-preparar-'));
  try {
    const bin = join(raiz, 'bin');
    const runner = join(raiz, 'runner');
    mkdirSync(bin);
    mkdirSync(runner);
    const docker = join(bin, 'docker');
    writeFileSync(docker, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$REGISTRO_DOCKER"\n[ "$1" != image ]\n');
    const permisosPrivados = 0o700;
    chmodSync(docker, permisosPrivados);
    const archivo = join(raiz, 'argumentos');
    const guion = fileURLToPath(new URL('../../herramientas/mantenimiento/navegadores-en-imagen.sh', import.meta.url));
    const r = spawnSync('bash', [guion, '--preparar'], {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        RUNNER_TEMP: runner,
        GITHUB_WORKSPACE: raiz,
        REGISTRO_DOCKER: archivo,
        FARO_NODE_IMAGEN: process.execPath,
      },
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    const lineas = readFileSync(archivo, 'utf8').trim().split('\n');
    assert.equal(lineas.filter((v) => v.startsWith('pull ')).length, 1);
    assert.match(lineas.at(-1), /--pull=never.*--network=none/);
    assert.match(lineas.at(-1), /herramientas\/mantenimiento\/comprobar-navegadores-imagen\.mjs/);
    const huellas = lineas.flatMap((v) => v.match(/sha256:[a-f0-9]{64}/g) ?? []);
    assert.equal(new Set(huellas).size, 1);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});
