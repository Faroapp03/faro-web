import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mantenimientoDelEntorno, variablesDeTexto } from '../../src/plataforma/cloudflare/panel-del-worker.ts';
import { variablesDelServicio } from '../../src/plataforma/variables-del-servicio.ts';

test('el mantenimiento conserva su pin y el perfil de consultas solo admite las variables de servicio', () => {
  const entorno = {
    ASSETS: { fetch: async () => new Response(null) },
    FARO_MCP: 'no',
    FARO_PUENTE_CODIGO: 'pin-sintetico-del-puente',
  };
  assert.deepEqual(variablesDelServicio(variablesDeTexto(entorno)), { FARO_MCP: 'no' });
  assert.equal(mantenimientoDelEntorno(entorno).variables.FARO_PUENTE_CODIGO, entorno.FARO_PUENTE_CODIGO);
  assert.throws(() => variablesDelServicio(variablesDeTexto({ ...entorno, FARO_PUENTE_DESCONOCIDO: 'prueba' })));
});
