// El manifiesto del dispositivo nombra todo lo que publica la web construida, no solo el motor y el paquete: cada
// archivo con su huella, menos el service worker y firmas/, que no pueden nombrarse a sí mismos, y lo que excluye su
// .assetsignore, que no se publica. Lo publicado que no se sirve a cualquiera va además en `sin_copia`. Y el lector del
// dispositivo tiene que admitir todas sus rutas: una que no cumpla su forma se detecta al construir.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { manifiestoDelDispositivo, vaEnElManifiesto } from '../../herramientas/web/manifiesto-del-dispositivo.ts';
import { FirmaRechazada, huella } from '../../web/scripts/firmas/firmas.js';
import { leerManifiesto } from '../../web/scripts/firmas/manifiesto-firmado.js';

const VERSION = 'abc';
const ARCHIVOS: Record<string, string> = {
  '.assetsignore': '.assetsignore\n*.md\n',
  'LEEME.md': 'no se publica\n',
  'inicio.html': '<!doctype html><title>Inicio</title>\n',
  'estilos/base.css': 'body{margin:0}\n',
  'js/chunk-AB12.js': 'export const a = 1;\n',
  'administracion/index.html': '<!doctype html><title>Panel</title>\n',
  'no-existe.html': '<!doctype html><title>404</title>\n',
  'openapi.json': '{}\n',
  'motor/entrada.js': 'export const motor = 1;\n',
  [`paquete/${VERSION}/datos.json`]: '{"datos":[]}\n',
  'service-worker.js': '// servicio\n',
  'firmas/manifiesto.json': '{}\n',
  'firmas/manifiesto.firma.json': '{}\n',
};

function web(t: TestContext, archivos: Record<string, string> = ARCHIVOS): string {
  const carpeta = mkdtempSync(join(tmpdir(), 'faro-manifiesto-web-'));
  t.after(() => rmSync(carpeta, { recursive: true, force: true }));
  for (const [ruta, contenido] of Object.entries(archivos)) {
    mkdirSync(dirname(join(carpeta, ruta)), { recursive: true });
    writeFileSync(join(carpeta, ruta), contenido);
  }
  return carpeta;
}

test('el manifiesto nombra todo lo publicado con su huella, salvo el service worker, firmas/ y lo excluido', (t) => {
  const bytes = manifiestoDelDispositivo(web(t), VERSION);
  const { paquete, archivos } = leerManifiesto(bytes, VERSION);
  assert.equal(paquete, VERSION);
  const nombrados = Object.keys(ARCHIVOS)
    .filter((ruta) => !['.assetsignore', 'LEEME.md', 'service-worker.js'].includes(ruta) && !ruta.startsWith('firmas/'))
    .sort();
  assert.deepEqual([...archivos.keys()], nombrados);
  for (const ruta of nombrados) {
    assert.equal(archivos.get(ruta), huella(new TextEncoder().encode(ARCHIVOS[ruta])), ruta);
  }
  const leido = JSON.parse(new TextDecoder().decode(bytes)) as { sin_copia?: string[] };
  assert.deepEqual(leido.sin_copia, ['administracion/index.html', 'no-existe.html', 'openapi.json']);
});

test('sin nada reservado no hay sin_copia, y la regla de lo que entra es una sola', (t) => {
  const { 'administracion/index.html': _panel, 'no-existe.html': _no, 'openapi.json': _api, ...publico } = ARCHIVOS;
  const leido = JSON.parse(new TextDecoder().decode(manifiestoDelDispositivo(web(t, publico), VERSION))) as object;
  assert.ok(!Object.hasOwn(leido, 'sin_copia'));
  assert.deepEqual(
    ['service-worker.js', 'firmas/manifiesto.json', 'firmas/manifiesto.firma.json', 'inicio.html', 'motor/a.js'].map(
      vaEnElManifiesto,
    ),
    [false, false, false, true, true],
  );
});

test('una ruta publicada que el lector del dispositivo no admite se rechaza al leer el manifiesto', (t) => {
  for (const ruta of ['Carpeta/pagina.html', 'con.punto/estilo.css', 'con espacio.js']) {
    const bytes = manifiestoDelDispositivo(web(t, { ...ARCHIVOS, [ruta]: 'x\n' }), VERSION);
    assert.throws(
      () => leerManifiesto(bytes, VERSION),
      (error: unknown) => error instanceof FirmaRechazada && error.motivo === 'formato' && error.message.includes(ruta),
      ruta,
    );
  }
});
