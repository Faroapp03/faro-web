import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CABECERA_CONTRATO, CONTRATO_API } from '../../src/api/metadatos-http.ts';
import { ESTADO_HTTP } from '../../src/comun/estados-http.ts';
import { PAQUETE } from '../../src/plataforma/cloudflare/paquete.ts';

const PREPARADOS = ['esco', 'vectores', 'catalan', 'clasificaciones'] as const;
const diferido = (parte: string) => typeof Object.getOwnPropertyDescriptor(PAQUETE, parte)?.get === 'function';

const pedir = (ruta: string) =>
  new Request(`https://ejemplo.invalid${ruta}`, { headers: { [CABECERA_CONTRATO]: String(CONTRATO_API) } });

test('servir estáticos y la salud no preparan el buscador; la primera ruta que busca lo prepara sin cambiar su respuesta', async () => {
  for (const parte of PREPARADOS) {
    assert.equal(diferido(parte), true, `inicio: ${parte}`);
  }
  const worker = (await import('../../src/plataforma/cloudflare/worker.ts')).default;
  for (const parte of PREPARADOS) {
    assert.equal(diferido(parte), true, `import: ${parte}`);
  }
  const env = {
    ASSETS: { fetch: async () => new Response('no encontrado', { status: ESTADO_HTTP.noEncontrado }) },
    FARO_SECRETO_FIRMA: 'firma-sintetica-independiente-de-al-menos-32-bytes',
  };
  const estatico = await worker.fetch(new Request('https://ejemplo.invalid/scripts/acceso.js'), env);
  assert.equal(estatico.status, ESTADO_HTTP.noEncontrado);
  for (const parte of PREPARADOS) {
    assert.equal(diferido(parte), true, `estático: ${parte}`);
  }
  // La salud monta la API pero no usa el buscador: no lo prepara.
  const saludes = await Promise.all([worker.fetch(pedir('/api/salud'), env), worker.fetch(pedir('/api/salud'), env)]);
  for (const respuesta of saludes) {
    assert.equal(respuesta.status, ESTADO_HTTP.correcto);
    const cuerpo: unknown = await respuesta.json();
    assert.ok(cuerpo && typeof cuerpo === 'object' && 'estado' in cuerpo);
    assert.equal(cuerpo.estado, 'ok');
  }
  for (const parte of PREPARADOS) {
    assert.equal(diferido(parte), true, `salud: ${parte}`);
  }
  // Dos peticiones simultáneas a la primera ruta que busca: lo preparan una vez y responden las dos.
  const fichas = await Promise.all([
    worker.fetch(pedir('/api/grupos/4224'), env),
    worker.fetch(pedir('/api/grupos/4224'), env),
  ]);
  for (const respuesta of fichas) {
    assert.equal(respuesta.status, ESTADO_HTTP.correcto);
  }
  for (const parte of PREPARADOS) {
    assert.equal(diferido(parte), false, `API: ${parte}`);
  }
});
