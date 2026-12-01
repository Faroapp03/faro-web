import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VERSION_A2A } from '../../src/api/a2a/tarjeta.ts';
import { crearApi, type ResponderApi } from '../../src/api/api.ts';
import { crearServidorDeAgentes } from '../../src/api/mcp/servidor-mcp.ts';
import { CABECERA_CONTRATO, CONTRATO_API } from '../../src/api/metadatos-http.ts';
import { MS_POR_MINUTO } from '../../src/comun/tiempo.ts';
import { motorDeCursos } from '../../src/plataforma/motor-de-cursos.ts';
import { crearApiLocal } from '../../src/plataforma/navegador/api-local.ts';
import { ofrecerHerramientas } from '../../web/scripts/webmcp.js';
import { administracionDeAgentes } from '../ayudas/socios-api.ts';
import { CURSO_DE_PRUEBA, datosConCurso, OCUPACION_DE_PRUEBA } from '../fixtures/curso-de-prueba.ts';

const ORIGEN = 'https://faro.invalid';
const SECRETO = 'firma-sintetica-para-la-prueba-de-fecha-de-cursos';
const HERRAMIENTA = 'formacion_oficial';
const BIEN = 200;
const MINUTOS_DE_MEDIA_HORA = 30;
const MEDIA_HORA_MS = MINUTOS_DE_MEDIA_HORA * MS_POR_MINUTO;
type FichaDeCurso = { id: string };
type FormacionOficial = { cursos: { mostrados: FichaDeCurso[] } };

function apiConCurso(fin: string, hoy?: () => string) {
  return crearApi({
    datos: datosConCurso(fin),
    origenesPermitidos: [],
    agentes: { mcp: hoy ? { hoy } : true, a2a: hoy ? { hoy } : true },
    administracion: administracionDeAgentes().opciones,
  });
}
async function paginaDeCursos(api: ResponderApi, fecha?: string) {
  const url = new URL('/api/cursos?fuente=soc', ORIGEN);
  if (fecha !== undefined) {
    url.searchParams.set('fecha', fecha);
  }
  const respuesta = await api(new Request(url, { headers: { [CABECERA_CONTRATO]: String(CONTRATO_API) } }));
  assert.equal(respuesta.status, BIEN);
  return (await respuesta.json()) as { fecha: string; fichas: FichaDeCurso[] };
}
async function cursos(api: ResponderApi) {
  const datos = await paginaDeCursos(api);
  return {
    fecha: datos.fecha,
    muestraCurso: datos.fichas.some((ficha) => ficha.id === `soc:${CURSO_DE_PRUEBA}`),
  };
}
async function rpc<Resultado>(
  api: ResponderApi,
  ruta: string,
  { method, params, version }: { method: string; params: object; version?: string },
) {
  const respuesta = await api(
    new Request(new URL(ruta, ORIGEN), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(version ? { 'a2a-version': version } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }),
  );
  assert.equal(respuesta.status, BIEN);
  const cuerpo = (await respuesta.json()) as { error?: unknown; result: Resultado };
  assert.equal(cuerpo.error, undefined);
  return cuerpo.result;
}
function muestraCurso(contenido: FormacionOficial) {
  return contenido.cursos.mostrados.some((curso) => curso.id === CURSO_DE_PRUEBA);
}
async function mcp(api: ResponderApi) {
  const resultado = await rpc<{ isError: boolean; structuredContent: FormacionOficial }>(api, '/mcp', {
    method: 'tools/call',
    params: { name: HERRAMIENTA, arguments: OCUPACION_DE_PRUEBA },
  });
  assert.equal(resultado.isError, false);
  return muestraCurso(resultado.structuredContent);
}
async function a2a(api: ResponderApi) {
  const resultado = await rpc<{ message: { parts: { data: FormacionOficial }[] } }>(api, '/a2a', {
    method: 'SendMessage',
    version: VERSION_A2A,
    params: {
      message: {
        role: 'ROLE_USER',
        messageId: 'sintetico',
        parts: [{ data: { skill: HERRAMIENTA, arguments: OCUPACION_DE_PRUEBA } }],
      },
    },
  });
  const parte = resultado.message.parts[0];
  assert.ok(parte);
  return muestraCurso(parte.data);
}
async function webMcp(fin: string) {
  const local = await crearApiLocal({ datos: datosConCurso(fin), secretoFirma: SECRETO, motorDeCursos });
  const herramientas = new Map<string, Parameters<Parameters<typeof ofrecerHerramientas>[0]['registerTool']>[0]>();
  await ofrecerHerramientas(
    {
      registerTool: async (herramienta) => {
        herramientas.set(herramienta.name, herramienta);
      },
    },
    {
      transporte: (ruta, opciones) => local(new Request(new URL(ruta, ORIGEN), opciones)),
    },
  );
  const herramienta = herramientas.get(HERRAMIENTA);
  assert.ok(herramienta);
  return async () => muestraCurso((await herramienta.execute(OCUPACION_DE_PRUEBA, {})) as FormacionOficial);
}

for (const [fin, siguiente, cierre] of [
  ['2026-12-30', '2026-12-31', '2026-12-30T23:00:00Z'],
  ['2027-03-28', '2027-03-29', '2027-03-28T22:00:00Z'],
  ['2027-06-30', '2027-07-01', '2027-06-30T22:00:00Z'],
  ['2027-10-31', '2027-11-01', '2027-10-31T23:00:00Z'],
] as const) {
  const instante = Date.parse(cierre);
  test(`GET /api/cursos usa el día de Madrid en torno a ${cierre} y admite el día explícito`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: instante - MEDIA_HORA_MS });
    const api = await apiConCurso(fin);
    assert.deepEqual(await cursos(api), { fecha: fin, muestraCurso: true });
    const conFecha = await paginaDeCursos(api, fin);
    t.mock.timers.setTime(instante - 1);
    assert.deepEqual(await cursos(api), { fecha: fin, muestraCurso: true });
    t.mock.timers.setTime(instante);
    assert.deepEqual(await cursos(api), { fecha: siguiente, muestraCurso: false });
    t.mock.timers.setTime(instante + MEDIA_HORA_MS);
    assert.deepEqual(await paginaDeCursos(api, fin), conFecha);
    assert.deepEqual(await cursos(api), { fecha: siguiente, muestraCurso: false });
  });

  test(`formacion_oficial usa Madrid por MCP, WebMCP y A2A en torno a ${cierre}`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: instante - MEDIA_HORA_MS });
    const api = await apiConCurso(fin);
    const consultarWebMcp = await webMcp(fin);
    const consultarCanales = () => Promise.all([mcp(api), consultarWebMcp(), a2a(api)]);
    assert.deepEqual(await consultarCanales(), [true, true, true]);
    t.mock.timers.setTime(instante - 1);
    assert.deepEqual(await consultarCanales(), [true, true, true]);
    t.mock.timers.setTime(instante);
    assert.equal(crearServidorDeAgentes().hoy(), fin, 'El día general sigue en UTC');
    assert.deepEqual(await consultarCanales(), [false, false, false]);
    t.mock.timers.setTime(instante + MEDIA_HORA_MS);
    assert.deepEqual(await consultarCanales(), [false, false, false]);
  });
}

test('MCP y A2A conservan el día que aporta el llamador', async (t) => {
  const fin = '2026-12-30';
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T12:00:00Z') });
  const api = await apiConCurso(fin, () => fin);
  assert.equal(await mcp(api), true);
  assert.equal(await a2a(api), true);
});
