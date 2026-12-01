import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const original = fileURLToPath(
  new URL('../../herramientas/mantenimiento/comprobar-navegadores-imagen.sh', import.meta.url),
);
function preparar(version, fallo) {
  const raiz = mkdtempSync(join(tmpdir(), 'faro-imagen-'));
  const herramientas = join(raiz, 'herramientas/mantenimiento');
  const paquete = join(raiz, 'node_modules/playwright-core');
  const navegadores = join(raiz, 'motores');
  const runner = join(raiz, 'runner');
  for (const p of [herramientas, paquete, navegadores, runner]) {
    mkdirSync(p, { recursive: true });
  }
  copyFileSync(original, join(herramientas, 'comprobar-navegadores-imagen.sh'));
  writeFileSync(join(paquete, 'package.json'), JSON.stringify({ version, type: 'module', exports: './index.js' }));
  writeFileSync(
    join(paquete, 'index.js'),
    `import {appendFileSync} from 'node:fs';
    if (process.env.SECRETO || process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) throw Error('entorno no filtrado');
    function motor(n) { return { async launch() { if (n === ${JSON.stringify(fallo)}) throw Error('motor fallido');
      return {async close(){appendFileSync(${JSON.stringify(join(raiz, 'cerrados'))}, n+'\\n')}} } } }
    export const chromium=motor('chromium'), firefox=motor('firefox'), webkit=motor('webkit');`,
  );
  const entorno = {
    PATH: process.env.PATH,
    RUNNER_TEMP: runner,
    GITHUB_ENV: join(raiz, 'github-env'),
    FARO_RUTA_NAVEGADORES_IMAGEN: navegadores,
    SECRETO: 'no debe llegar',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'no debe llegar',
  };
  const ejecutar = () =>
    spawnSync('bash', [join(herramientas, 'comprobar-navegadores-imagen.sh')], {
      cwd: raiz,
      env: entorno,
      encoding: 'utf8',
    });
  return { raiz, navegadores, ejecutar, limpiar: () => rmSync(raiz, { recursive: true, force: true }) };
}
test('comprueba y cierra los tres motores, filtra secretos y solo entonces exporta la ruta', () => {
  const f = preparar('1.64.0', '');
  try {
    const r = f.ejecutar();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(join(f.raiz, 'cerrados'), 'utf8'), 'chromium\nfirefox\nwebkit\n');
    assert.equal(readFileSync(join(f.raiz, 'github-env'), 'utf8'), `PLAYWRIGHT_BROWSERS_PATH=${f.navegadores}\n`);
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
      const r = f.ejecutar();
      assert.notEqual(r.status, 0);
      assert.throws(() => readFileSync(join(f.raiz, 'github-env')));
    } finally {
      f.limpiar();
    }
  });
}
