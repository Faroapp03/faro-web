import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CABECERA_CONTRATO, CONTRATO_API } from '../../src/api/metadatos-http.ts';
import { ESTADO_HTTP } from '../../src/comun/estados-http.ts';
import { cargarDatos } from '../../src/plataforma/node/datos.ts';
import { RUTAS } from '../../src/plataforma/node/rutas.ts';

const pedir = (ruta: string) =>
  new Request(`https://ejemplo.invalid${ruta}`, { headers: { [CABECERA_CONTRATO]: String(CONTRATO_API) } });

test('estáticos y salud no leen el paquete; las rutas factuales lo piden cuando lo necesitan', async () => {
  let lecturas = 0;
  const worker = (await import('../../src/plataforma/cloudflare/worker.ts')).default;
  const env = {
    ASSETS: { fetch: async () => new Response('no encontrado', { status: ESTADO_HTTP.noEncontrado }) },
    OBTENER_PAQUETE: async () => {
      lecturas++;
      return cargarDatos(RUTAS.paquete);
    },
    FARO_SECRETO_FIRMA: 'firma-sintetica-independiente-de-al-menos-32-bytes',
  };
  const estatico = await worker.fetch(new Request('https://ejemplo.invalid/scripts/acceso.js'), env);
  assert.equal(estatico.status, ESTADO_HTTP.noEncontrado);
  assert.equal(lecturas, 0, 'estáticos no leen el paquete');
  // La salud monta la API pero no usa el buscador: no lo prepara.
  const saludes = await Promise.all([worker.fetch(pedir('/api/salud'), env), worker.fetch(pedir('/api/salud'), env)]);
  for (const respuesta of saludes) {
    assert.equal(respuesta.status, ESTADO_HTTP.correcto);
    const cuerpo: unknown = await respuesta.json();
    assert.ok(cuerpo && typeof cuerpo === 'object' && 'estado' in cuerpo);
    assert.equal(cuerpo.estado, 'ok');
  }
  assert.equal(lecturas, 0, 'salud no lee el paquete');
  // Dos peticiones simultáneas a la primera ruta factual piden sus datos y ambas responden.
  const fichas = await Promise.all([
    worker.fetch(pedir('/api/grupos/4224'), env),
    worker.fetch(pedir('/api/grupos/4224'), env),
  ]);
  for (const respuesta of fichas) {
    assert.equal(respuesta.status, ESTADO_HTTP.correcto);
  }
  assert.equal(lecturas, fichas.length);
});
