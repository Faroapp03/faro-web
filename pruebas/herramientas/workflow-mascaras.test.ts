import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseDocument } from 'yaml';
import { ENTORNO_RUNNER as RUNNER, GUION_MASCARAS as RUTA } from './fixture-mascaras-runner.ts';

const RAIZ = fileURLToPath(new URL('../..', import.meta.url));
const ORDEN = `/usr/bin/python3 -IS ${RUTA}`;
const CUENTA = 'a001b002c003d004a005b006c007d008';
const ALMACEN = {
  endpoint: `https://${CUENTA}.r2.cloudflarestorage.com`,
  bucket: 'deposito-ficticio',
  prefijo: 'espacio-ficticio/datos',
  region: 'auto',
  version: 1,
};
const VINCULO = JSON.stringify({ propietarios: ['entidad-de-prueba'], repositorioId: 'identificador-ficticio' });
const CAMPO = 'parte%0A\r\n::warning::parte-ficticia';
const FIRMA = { formato: 1, claves: [{ privada: CAMPO, publica: 'publica-ficticia' }] };
const VARIABLES = {
  FARO_ALMACEN_S3: JSON.stringify(ALMACEN),
  FARO_FIRMA_DIARIA: JSON.stringify(FIRMA),
  FARO_CLOUDFLARE_CONFIGURACION_JSON: JSON.stringify({
    account_id: CUENTA,
    name: 'principal-ficticio',
    services: [{ service: 'cursos-ficticio' }],
    routes: [{ pattern: 'portal.example.invalid' }],
    vars: { FARO_FICTICIA: VINCULO },
  }),
  FARO_CLOUDFLARE_CURSOS_CONFIGURACION_JSON: JSON.stringify({ name: 'cursos-ficticio' }),
  VARIABLE_AJENA: 'dato-fuera-de-alcance',
};
function ejecutar(env: NodeJS.ProcessEnv) {
  return spawnSync('/usr/bin/python3', ['-IS', join(RAIZ, RUTA)], { env, encoding: 'utf8' });
}
test('el runner recibe un único comando escapado por valor sensible, incluidas las partes del endpoint de R2', () => {
  const r = ejecutar({ ...RUNNER, ...VARIABLES });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  const lineas = r.stdout.trimEnd().split('\n');
  const valores = [
    CUENTA,
    ALMACEN.endpoint,
    new URL(ALMACEN.endpoint).hostname,
    ALMACEN.bucket,
    ALMACEN.prefijo,
    'principal-ficticio',
    'cursos-ficticio',
    'portal.example.invalid',
    VINCULO,
    'identificador-ficticio',
    'entidad-de-prueba',
    'parte%250A%0D%0A::warning::parte-ficticia',
  ];
  assert.deepEqual(lineas.sort(), valores.map((v) => `::add-mask::${v}`).sort());
});
test('el filtro de salidas del job conserva los campos privados cortos y respeta el ámbito y el contrato públicos', () => {
  // El runner omite un job output si MaskSecrets modificaría su valor. Para estos escalares ASCII basta
  // la sustitución literal. Cada job ejecuta un runner independiente; los step outputs permanecen disponibles localmente.
  function exportar(env: NodeJS.ProcessEnv, valor: string) {
    const r = ejecutar({ ...RUNNER, ...env });
    assert.equal(r.status, 0, r.stderr);
    const mascaras = r.stdout
      .trimEnd()
      .split('\n')
      .filter(Boolean)
      .map((orden) => orden.slice('::add-mask::'.length));
    return mascaras.some((privada) => valor.includes(privada)) ? undefined : valor;
  }
  const perfil = (vars: Record<string, string>) => ({
    FARO_CLOUDFLARE_CONFIGURACION_JSON: JSON.stringify({
      assets: { binding: 'ASSETS', html_handling: 'none' },
      services: [{ binding: 'CURSOS', service: 'servicio-ficticio' }],
      vars,
    }),
  });
  const publicos = perfil({ FARO_ADMIN_EXIGIR_MFA: 'si' });
  assert.equal(exportar(publicos, 'ASSETS CURSOS none sin-pendientes'), 'ASSETS CURSOS none sin-pendientes');
  for (const privado of ['1', 'si', 'v1']) {
    assert.equal(exportar(perfil({ CUENTA_PRIVADA: privado }), privado), undefined);
  }
  assert.equal(exportar(publicos, 'servicio-ficticio'), undefined);
  const deposito = (prefijo: string) => ({ FARO_ALMACEN_S3: JSON.stringify({ ...ALMACEN, prefijo }) });
  assert.equal(exportar(deposito('1'), '21'), undefined);
  assert.equal(exportar(deposito('1'), 'rechazado'), 'rechazado');
  assert.equal(exportar(deposito('cha'), 'rechazado'), undefined);
  assert.equal(exportar(deposito('si'), 'sin-pendientes'), undefined);
});

test('fuera del runner oficial falla sin emitir campos ni comandos', () => {
  for (const entorno of [{}, { ...RUNNER, RUNNER_ENVIRONMENT: 'self-hosted' }]) {
    const r = ejecutar({ ...entorno, ...VARIABLES });
    assert.notEqual(r.status, 0);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, 'El registro de máscaras requiere el runner alojado de GitHub.\n');
  }
});
test('un documento ilegible, duplicado o con controles inesperados detiene el paso sin filtrar su contenido', () => {
  for (const json of [
    '{"name":"sentinela-privada",',
    '{"name":"sentinela-privada","name":"otro"}',
    '[]',
    JSON.stringify({ name: 'sentinela-privada\u0000' }),
  ]) {
    const r = ejecutar({ ...RUNNER, ...VARIABLES, FARO_CLOUDFLARE_CURSOS_CONFIGURACION_JSON: json });
    assert.notEqual(r.status, 0);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, 'No se pudieron preparar las máscaras de un secreto compuesto.\n');
  }
});
test('un secreto opcional vacío deja el diagnóstico de ausencia a su consumidor', () => {
  const r = ejecutar({ ...RUNNER, FARO_FIRMA_DIARIA: '' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
});
type Paso = { env?: Record<string, string>; run?: string; name: string };
type Trabajo = { steps: Paso[]; defaults?: { run?: { shell?: string } } };
function trabajosDe(nombre: string) {
  const doc = parseDocument(readFileSync(join(RAIZ, '.github/workflows', `${nombre}.yml`), 'utf8'));
  assert.deepEqual(doc.errors, []);
  return (doc.toJS() as { jobs: Record<string, Trabajo> }).jobs;
}
function pasosDe(nombre: string) {
  return Object.values(trabajosDe(nombre)).flatMap((job) => job.steps);
}
test('cada paso protege los campos antes de usar sus secretos, en sus dos workflows y sin añadir receptores', () => {
  const receptores = [];
  for (const paso of [...pasosDe('actualizar'), ...pasosDe('calidad')]) {
    const recibeJSON = Object.keys(paso.env ?? {}).some((k) => Object.hasOwn(VARIABLES, k) && k !== 'VARIABLE_AJENA');
    const ordenes = paso.run?.trim().split('\n') ?? [];
    const registradas = ordenes.filter((o) => o === ORDEN);
    assert.deepEqual(registradas, recibeJSON ? [ORDEN] : [], paso.name);
    if (recibeJSON) {
      assert.equal(ordenes[0], ORDEN, paso.name);
      receptores.push(paso.name);
    }
  }
  assert.deepEqual(receptores, [
    'Ensayar con la base de producción en una copia aislada',
    'Construir y conservar el candidato',
    'Archivar el diagnóstico privado',
    'Activar o recuperar el candidato conservado',
  ]);
});

test('un perfil dañado interrumpe el shell real del paso antes de alcanzar su consumidor', () => {
  const { candidato } = trabajosDe('actualizar');
  assert.equal(candidato?.defaults?.run?.shell, 'bash --noprofile --norc -euo pipefail {0}');
  const paso = candidato?.steps.find(({ name }) => name === 'Construir y conservar el candidato');
  const preparacion = paso?.run?.trim().split('\n')[0];
  assert.equal(preparacion, ORDEN);
  const r = spawnSync(
    '/bin/bash',
    ['--noprofile', '--norc', '-euo', 'pipefail', '-c', `${preparacion}\nprintf consumidor-ejecutado`],
    {
      cwd: RAIZ,
      env: { ...RUNNER, FARO_ALMACEN_S3: '{ficticio' },
      encoding: 'utf8',
    },
  );
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, 'No se pudieron preparar las máscaras de un secreto compuesto.\n');
});
