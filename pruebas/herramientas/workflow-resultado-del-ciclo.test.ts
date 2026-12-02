import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseDocument } from 'yaml';
import { entornoParaMascaras } from './fixture-mascaras-runner.ts';

const ARCHIVO = new URL('../../.github/workflows/actualizar.yml', import.meta.url);
const PLAZO_MS = 10_000;
const PERMISOS_EJECUTABLE = 0o755;

function objeto(entrada: unknown): Record<string, unknown> {
  assert.ok(entrada !== null && typeof entrada === 'object' && !Array.isArray(entrada));
  return entrada as Record<string, unknown>;
}
function texto(entrada: unknown): string {
  assert.equal(typeof entrada, 'string');
  return entrada as string;
}
function candidatoDelWorkflow(): Record<string, unknown> {
  const documento = parseDocument(readFileSync(ARCHIVO, 'utf8'), { uniqueKeys: true });
  assert.deepEqual(documento.errors, []);
  return objeto(objeto(objeto(documento.toJS()).jobs).candidato);
}

const CICLO = 'Construir y conservar el candidato';
function tablaDePrueba(falloDelRitmo: boolean) {
  return falloDelRitmo ? 'echo "ruido del resumen"; exit 7' : `printf 'TABLA %s %s\\n' "$(basename "$3")" "$4"; exit 0`;
}
function ejecutarCiclo(t: { after: (f: () => void) => void }, salida: string, codigo = 0, falloDelRitmo = false) {
  const raiz = mkdtempSync(join(realpathSync(tmpdir()), 'resultado del ciclo '));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const trabajo = join(raiz, 'trabajo');
  mkdirSync(join(trabajo, '.venv', 'bin'), { recursive: true });
  const python = join(trabajo, '.venv', 'bin', 'python');
  // El mismo ejecutable hace de supervisor y de resumen del ritmo: este recibe la carpeta de trabajos y el comienzo
  // del job, y escribe lo que haría de tabla.
  const ritmo = tablaDePrueba(falloDelRitmo);
  writeFileSync(
    python,
    `#!/bin/bash\nif [[ "$*" == *resumen_del_ritmo* ]]; then ${ritmo}; fi\nprintf '%s\\n' "$FALSO_SALIDA"\nexit ${codigo}\n`,
  );
  chmodSync(python, PERMISOS_EJECUTABLE);
  const temporal = join(raiz, 'temporal');
  mkdirSync(temporal);
  writeFileSync(join(temporal, 'inicio-del-job'), '1795000000\n');
  const salidas = join(raiz, 'salidas');
  writeFileSync(salidas, '');
  const resumen = join(raiz, 'resumen del job');
  writeFileSync(resumen, '');
  const r = spawnSync(
    '/bin/bash',
    ['--noprofile', '--norc', '-euo', 'pipefail', '-c', texto(candidatoPaso(CICLO).run)],
    {
      cwd: trabajo,
      env: {
        PATH: '/usr/bin:/bin',
        ...entornoParaMascaras(trabajo),
        GITHUB_WORKSPACE: trabajo,
        RUNNER_TEMP: temporal,
        GITHUB_OUTPUT: salidas,
        GITHUB_STEP_SUMMARY: resumen,
        FALSO_SALIDA: salida,
      },
      encoding: 'utf8',
      timeout: PLAZO_MS,
    },
  );
  return {
    estado: r.status,
    stdout: r.stdout,
    stderr: r.stderr,
    escrito: readFileSync(salidas, 'utf8'),
    resumen: readFileSync(resumen, 'utf8'),
  };
}
function candidatoPaso(nombre: string): Record<string, unknown> {
  const candidato = candidatoDelWorkflow();
  assert.ok(Array.isArray(candidato.steps));
  const encontrado = candidato.steps.map(objeto).find((p) => p.name === nombre);
  assert.ok(encontrado, nombre);
  return encontrado;
}

test('el candidato expone el resultado del ciclo como salida del trabajo, sin permisos nuevos', () => {
  const candidato = candidatoDelWorkflow();
  assert.deepEqual(objeto(candidato.outputs).resultado_ciclo, `\${{ steps.ciclo.outputs.resultado_ciclo }}`);
  assert.equal(candidatoPaso(CICLO).id, 'ciclo');
  assert.deepEqual(candidato.permissions, { contents: 'read', 'id-token': 'write' });
  assert.doesNotMatch(texto(candidatoPaso(CICLO).run), /\$\{\{/);
});

test('la salida del candidato solo admite la lista cerrada de resultados y el resumen se sigue imprimiendo', (t) => {
  for (const resultado of ['validado', 'sin-pendientes', 'rechazado']) {
    const linea = `{"version":1,"estado":"aplicado","resultado":"${resultado}"}`;
    const r = ejecutarCiclo(t, linea);
    assert.equal(r.estado, 0);
    assert.equal(r.escrito, `resultado_ciclo=${resultado}\n`);
    assert.equal(r.stdout, `${linea}\n`);
  }
  for (const linea of [
    '{"resultado":"otro"}',
    '{"resultado":"Rechazado"}',
    '{"resultado":3}',
    '{"resultado":null}',
    '{"version":1}',
    'no es JSON',
    '',
  ]) {
    const r = ejecutarCiclo(t, linea);
    assert.equal(r.escrito, '', linea);
  }
});

/** Pasa un resumen confirmado por el filtro real del supervisor (`ejecutar_mantenimiento.resumen_publico`). */
function resumenPublico(confirmado: Record<string, unknown>): string {
  const filtro = spawnSync(
    fileURLToPath(new URL('../../.venv/bin/python', import.meta.url)),
    [
      '-B',
      '-c',
      [
        'import json, sys',
        'from plataforma_datos.orquestacion.ejecutar_mantenimiento import resumen_publico',
        'print(json.dumps(resumen_publico(json.loads(sys.argv[1])), separators=(",", ":")))',
      ].join('\n'),
      JSON.stringify(confirmado),
    ],
    { cwd: fileURLToPath(new URL('../../', import.meta.url)), encoding: 'utf8', timeout: PLAZO_MS },
  );
  assert.equal(filtro.status, 0, filtro.stderr);
  return filtro.stdout.trim();
}

test('lo que el supervisor imprime, y el paso deja en el registro público, solo lleva campos cerrados', (t) => {
  // Los resúmenes confirmados llevan la identidad de la ejecución y, al activar, la de Cloudflare; el supervisor solo
  // imprime sus campos cerrados. El paso publica esa línea tal cual y sigue leyendo su resultado.
  const solicitud = '11111111-1111-4111-8111-111111111111';
  const version = '22222222-2222-4222-8222-222222222222';
  const despliegue = '33333333-3333-4333-8333-333333333333';
  const referencia = { solicitudId: solicitud, revisionReserva: 7654321, runId: '987654321' };
  const privados = [
    'solicitudId',
    'revisionReserva',
    'runId',
    'versionId',
    'deploymentId',
    solicitud,
    '7654321',
    '987654321',
    version,
    despliegue,
  ];
  const candidato = resumenPublico({ version: 1, estado: 'aplicado', ...referencia, resultado: 'validado' });
  const r = ejecutarCiclo(t, candidato);
  assert.equal(r.estado, 0);
  assert.equal(r.escrito, 'resultado_ciclo=validado\n');
  assert.deepEqual(JSON.parse(r.stdout), { version: 1, estado: 'aplicado', resultado: 'validado' });
  const confirmada = { version: 1, fase: 'confirmada', ...referencia, versionId: version, deploymentId: despliegue };
  const activacion = resumenPublico(confirmada);
  assert.deepEqual(JSON.parse(activacion), { version: 1, fase: 'confirmada' });
  const omitida = resumenPublico({ version: 1, fase: 'omitida', resultado: 'sin-pendientes', ...referencia });
  assert.deepEqual(JSON.parse(omitida), { version: 1, fase: 'omitida', resultado: 'sin-pendientes' });
  for (const privado of privados) {
    for (const publico of [r.stdout, activacion, omitida]) {
      assert.ok(!publico.includes(privado), privado);
    }
  }
});

test('la vigencia de la clave diaria sale como anotación de lista cerrada, sin tocar la salida ni el resultado', (t) => {
  const con = (firma: unknown) =>
    ejecutarCiclo(t, JSON.stringify({ version: 1, estado: 'aplicado', resultado: 'validado', firma }));
  const aviso = con('aviso');
  assert.equal(aviso.estado, 0);
  assert.match(aviso.stderr, /^::warning title=Firma de la web::.*30 días o menos/mu);
  assert.doesNotMatch(aviso.stderr, /^::error/mu);
  assert.equal(aviso.escrito, 'resultado_ciclo=validado\n');
  assert.doesNotMatch(aviso.stdout, /::/u);
  for (const estado of ['alarma', 'caducada', 'ilegible']) {
    const r = con(estado);
    assert.equal(r.estado, 0, estado);
    assert.match(r.stderr, new RegExp(`^::error title=Firma de la web::.*«${estado}»`, 'mu'));
    assert.equal(r.escrito, 'resultado_ciclo=validado\n');
  }
  // Vigente, sin clave o cualquier cosa fuera de la lista: ninguna anotación.
  for (const otro of ['vigente', 'sin-clave', 'otra', 'aviso\n::error::colada', 'ALARMA', true, null]) {
    assert.doesNotMatch(con(otro).stderr, /^::(?:warning|error)/mu, String(otro));
  }
  // El supervisor real deja pasar el estado y nada más: ni los días ni un texto libre.
  assert.deepEqual(JSON.parse(resumenPublico({ version: 1, firma: 'alarma', dias: '5' })), {
    version: 1,
    firma: 'alarma',
  });
  assert.deepEqual(JSON.parse(resumenPublico({ version: 1, firma: 'quedan 5 días' })), { version: 1 });
});

test('si el supervisor falla, el paso falla y no escribe ningún resultado', (t) => {
  const r = ejecutarCiclo(t, '{"resultado":"rechazado"}', 1);
  assert.equal(r.estado, 1);
  assert.equal(r.escrito, '');
});

test('el resumen del job recibe la tabla del ritmo del informe de este job, sin tocar la salida del paso', (t) => {
  const linea = '{"version":1,"estado":"aplicado","resultado":"validado"}';
  const r = ejecutarCiclo(t, linea);
  assert.equal(r.estado, 0);
  assert.equal(r.resumen, 'TABLA trabajos 1795000000\n');
  assert.equal(r.stdout, `${linea}\n`);
  assert.equal(r.escrito, 'resultado_ciclo=validado\n');
  // La tabla sale de un módulo que solo deja pasar nombres de servidor y números; el paso no escribe nada más ahí.
  const orden = texto(candidatoPaso(CICLO).run);
  assert.equal(orden.match(/GITHUB_STEP_SUMMARY/g)?.length, 1);
  assert.match(orden, /-m plataforma_datos\.orquestacion\.resumen_del_ritmo "\$RUNNER_TEMP\/trabajos" "\$inicio"/);
});

test('si la tabla del ritmo no se puede escribir, el paso termina igual y conserva su resultado', (t) => {
  const r = ejecutarCiclo(t, '{"resultado":"rechazado"}', 0, true);
  assert.equal(r.estado, 0);
  assert.equal(r.escrito, 'resultado_ciclo=rechazado\n');
  assert.equal(r.stdout, '{"resultado":"rechazado"}\n');
});

const DIAGNOSTICO = 'Diagnosticar el rechazo con las entradas locales';

test('el diagnóstico es posterior al acuse, descarta el entorno privado y el rechazo no activa', () => {
  const paso = candidatoPaso(DIAGNOSTICO);
  assert.match(texto(paso.if), /steps\.ciclo\.outcome == 'success'/);
  assert.match(texto(paso.if), /steps\.ciclo\.outputs\.resultado_ciclo == 'rechazado'/);
  assert.equal(paso['continue-on-error'], true);
  const fuente = readFileSync(ARCHIVO, 'utf8');
  assert.match(fuente, /needs\.candidato\.outputs\.resultado_ciclo != 'rechazado'/);
  assert.doesNotMatch(texto(paso.run), /secrets\.|ALMACEN|CLOUDFLARE/);
  assert.match(texto(paso.run), /env -i /);
});

function prepararDiagnostico(t: { after: (f: () => void) => void }) {
  const raiz = mkdtempSync(join(realpathSync(tmpdir()), 'diagnostico-cerrado-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  mkdirSync(join(raiz, '.venv', 'bin'), { recursive: true });
  const python = join(raiz, '.venv', 'bin', 'python');
  const salida = join(raiz, 'resumen');
  const ejecutar = (salidaPrivada: string) => {
    writeFileSync(
      python,
      `#!/bin/bash\n[[ -z "\${FARO_ALMACEN_S3:-}\${ACTIONS_ID_TOKEN_REQUEST_TOKEN:-}" ]] || exit 7\nprintf '%s\\n' '${salidaPrivada}'\nprintf '%s\\n' 'detalle-privado' >&2\n`,
    );
    chmodSync(python, PERMISOS_EJECUTABLE);
    return spawnSync(
      '/bin/bash',
      ['--noprofile', '--norc', '-euo', 'pipefail', '-c', texto(candidatoPaso(DIAGNOSTICO).run)],
      {
        cwd: raiz,
        env: {
          PATH: process.env.PATH,
          RUNNER_TEMP: raiz,
          GITHUB_SHA: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          DIAGNOSTICO_LOCAL: 'disponible',
          GITHUB_RUN_ID: '123',
          GITHUB_STEP_SUMMARY: salida,
          FARO_ALMACEN_S3: 'privado',
          ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'privado',
        },
        encoding: 'utf8',
        timeout: PLAZO_MS,
      },
    );
  };
  return { ejecutar, salida };
}

test('el paso diagnóstico retiene salidas imprevistas y solo anuncia contadores', (t) => {
  const { ejecutar, salida } = prepararDiagnostico(t);
  const interrumpido = ejecutar('{"documento":"contenido-privado"}');
  assert.notEqual(interrumpido.status, 0);
  assert.doesNotMatch(interrumpido.stdout + interrumpido.stderr, /privado/);
  const contadores = {
    diagnosticos: 1,
    bloqueadas: 0,
    correctas: 3,
    detenidas: 0,
    fallidas: 1,
    integridad: 0,
    omitidos: 0,
    reutilizadas: 0,
    terminados: 1,
  };
  const valido = ejecutar(JSON.stringify(contadores));
  assert.equal(valido.status, 0, valido.stderr);
  const publico = { ...contadores, sinGeneracionVerificable: 0 };
  assert.deepEqual(JSON.parse(valido.stdout), publico);
  assert.deepEqual(JSON.parse(readFileSync(salida, 'utf8')), publico);
});

test('un diagnóstico interrumpido y un archivo sin confirmar dejan avisos y contadores independientes', (t) => {
  const raiz = mkdtempSync(join(realpathSync(tmpdir()), 'cierre del diagnostico '));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  writeFileSync(join(raiz, 'inicio-del-job'), '1795000000');
  const resumen = join(raiz, 'resumen');
  const guion = texto(candidatoPaso('Anunciar los minutos del job').run);
  for (const [diagnostico, archivo, interrumpidos, sinArchivar] of [
    ['failure', 'success', 1, 0],
    ['cancelled', 'failure', 1, 1],
    ['success', 'failure', 0, 1],
    ['success', 'success', 0, 0],
  ] as const) {
    writeFileSync(resumen, '');
    const r = spawnSync('/bin/bash', ['-euo', 'pipefail', '-c', guion], {
      env: {
        PATH: '/usr/bin:/bin',
        GITHUB_JOB: 'candidato',
        RUNNER_TEMP: raiz,
        GITHUB_STEP_SUMMARY: resumen,
        DIAGNOSTICO_ESPERADO: 'disponible',
        RESULTADO_DIAGNOSTICO: diagnostico,
        RESULTADO_ARCHIVO: archivo,
      },
      encoding: 'utf8',
      timeout: PLAZO_MS,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(readFileSync(resumen, 'utf8')), {
      diagnosticosInterrumpidos: interrumpidos,
      diagnosticosSinArchivar: sinArchivar,
    });
    assert.equal(r.stdout.includes('::warning title=Diagnóstico interrumpido'), Boolean(interrumpidos));
    assert.equal(r.stdout.includes('::warning title=Archivo del diagnóstico'), Boolean(sinArchivar));
  }
});
