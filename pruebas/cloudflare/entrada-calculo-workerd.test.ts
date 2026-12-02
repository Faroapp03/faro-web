import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { CARPETA_CURSOS, conConstruccionCloudflare } from '../../herramientas/cloudflare/comprobar-construccion.ts';
import { ESTADO_HTTP } from '../../src/comun/estados-http.ts';
import { contextoConstruido } from '../ayudas/web-construida.ts';

const requerir = createRequire(import.meta.url);
const PLAZO_MS = 30_000;

/** Evalúa cada módulo como entrada real. Un export de datos que un arnés seleccione al importar no puede pasar. */
test('Workerd carga las entradas oficiales del principal y Cursos directamente', { timeout: PLAZO_MS }, async () => {
  const { Miniflare, convertV4MiniflareOptions } = requerir('miniflare');
  await conConstruccionCloudflare(
    async (directorio, construccion) => {
      for (const [rol, raiz, datos] of [
        ['principal', directorio, construccion.datos],
        ['cursos', join(directorio, CARPETA_CURSOS), construccion.cursos.datos],
      ] as const) {
        const mf = new Miniflare(
          convertV4MiniflareOptions({
            host: '127.0.0.1',
            cf: false,
            telemetry: { enabled: false },
            name: rol,
            compatibilityDate: '2026-10-01',
            compatibilityFlags:
              rol === 'principal'
                ? ['global_fetch_strictly_public', 'webcrypto_modern_algorithms']
                : ['global_fetch_strictly_public'],
            modules: [
              { type: 'ESModule', path: 'worker.mjs', contents: readFileSync(join(raiz, 'worker.mjs')) },
              ...datos.map(({ ruta }) => ({ type: 'Data', path: ruta, contents: readFileSync(join(raiz, ruta)) })),
            ],
            outboundService: () => {
              throw new Error('El ensayo local no admite red externa');
            },
          }),
        );
        try {
          await mf.ready;
          const respuesta = await mf.dispatchFetch('https://faro.example/');
          assert.equal(respuesta.status, rol === 'principal' ? ESTADO_HTTP.correcto : ESTADO_HTTP.noEncontrado);
          await respuesta.body?.cancel();
        } finally {
          await mf.dispose();
        }
      }
    },
    contextoConstruido(),
    'oficial',
  );
});
