import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { type TestContext, test } from 'node:test';
import {
  consultarSesionPortal,
  RUTA_CONSULTA_PORTAL,
} from '../../src/plataforma/acceso-publico/consulta-portal-durable.ts';
import { AccesoPublicoDurable } from '../../src/plataforma/acceso-publico/durable.ts';
import {
  NOMBRE_DEL_REGISTRO,
  ORIGEN_DEL_REGISTRO,
  RUTA_ENTRADA_DURABLE,
} from '../../src/plataforma/acceso-publico/entrada-portal-durable.ts';
import type { ValorSql } from '../../src/plataforma/acceso-publico/sqlite.ts';
import worker from '../../src/plataforma/cloudflare/worker-oficial.ts';
import { alarmaDurableDePrueba } from '../ayudas/alarma-durable.ts';

const ORIGEN = 'https://portal.example';
const CLAVE = 'portal-sintetico-para-probar-la-autoridad';
const EPOCA = '87654321-4321-4321-8321-876543210000';
const OTRA_EPOCA = '11111111-2222-4333-8111-000000000000';
const RUTA = '/acceso-web/entrar';
const ESTADO = '/acceso-web/estado';
const SIN_COOKIE = null;
const EXITO = 200;
const PROHIBIDO = 403;
const NO_DISPONIBLE = 503;
const CUOTA = 429;
const MAX_INTENTOS = 10;
const VIDA_COOKIE_MS = 3600000;
const VARIABLES = {
  FARO_CLAVE_GENERAL: CLAVE,
  FARO_SESION_PORTAL: 'firma-de-sesion-sintetica-independiente',
  FARO_LIMITE_PORTAL: 'limite-de-sesion-sintetico-independiente',
  FARO_EPOCA_CALCULO: EPOCA,
};

function cotejarConsulta(peticion: Request, sustituir?: () => Response) {
  assert.deepEqual([...peticion.headers.keys()], ['x-faro-epoca-del-portal', 'x-faro-token-del-portal']);
  assert.equal(peticion.body, null);
  return sustituir?.();
}

interface OpcionesDePrueba {
  epoca?: string;
  perder?: boolean;
  consulta?: () => Response;
}

async function pasarAlActor(
  actor: AccesoPublicoDurable,
  peticion: Request,
  llamadas: string[],
  opciones: OpcionesDePrueba,
) {
  const url = new URL(peticion.url);
  assert.equal(url.origin, ORIGEN_DEL_REGISTRO);
  llamadas.push(url.pathname);
  const sustituida = url.pathname === RUTA_CONSULTA_PORTAL ? cotejarConsulta(peticion, opciones.consulta) : undefined;
  const respuesta = sustituida ?? (await actor.fetch(peticion));
  if (opciones.perder) {
    await respuesta.body?.cancel();
    throw new Error('Transporte perdido después de la respuesta');
  }
  return respuesta;
}

function preparar(t: TestContext, opciones: OpcionesDePrueba = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const actor = new AccesoPublicoDurable(
    {
      storage: {
        ...alarmaDurableDePrueba(),
        sql: { exec: (s: string, ...v: ValorSql[]) => ({ toArray: () => db.prepare(s).all(...v) }) },
        transactionSync: <T>(accion: () => T): T => {
          db.exec('BEGIN IMMEDIATE');
          try {
            const resultado = accion();
            db.exec('COMMIT');
            return resultado;
          } catch (error) {
            db.exec('ROLLBACK');
            throw error;
          }
        },
      },
    },
    { ...VARIABLES, FARO_EPOCA_CALCULO: opciones.epoca ?? EPOCA },
  );
  const id = {};
  const llamadas: string[] = [];
  const entorno = {
    ...VARIABLES,
    ASSETS: { fetch: async () => new Response(null, { status: 404 }) },
    REGISTRO_SOCIOS: {
      idFromName(nombre: string) {
        assert.equal(nombre, NOMBRE_DEL_REGISTRO);
        return id;
      },
      get(valor: unknown) {
        assert.equal(valor, id);
        return { fetch: (peticion: Request) => pasarAlActor(actor, peticion, llamadas, opciones) };
      },
    },
    CALCULO_CONSULTAS: {
      idFromName: () => assert.fail('El login no usa los objetos de cálculo'),
      get: () => assert.fail('El login no usa los objetos de cálculo'),
    },
  };
  return { actor, db, llamadas, entorno };
}

function entrada(clave = CLAVE, origen = ORIGEN, extra: Record<string, string> = {}) {
  return new Request(ORIGEN + RUTA, {
    method: 'POST',
    headers: {
      origin: origen,
      'sec-fetch-site': 'same-origin',
      'cf-connecting-ip': '192.0.2.1',
      'content-type': 'application/x-www-form-urlencoded',
      ...extra,
    },
    body: new URLSearchParams({ usuario: 'Faro', clave }),
  });
}

function sesionActual(cookie: string) {
  return new Request(ORIGEN + ESTADO, { headers: { cookie } });
}
function sesiones(db: DatabaseSync) {
  return db.prepare('SELECT count(*) AS n FROM portal_sesiones').get()?.n;
}

test('el POST oficial hace una ida al mismo registro y la cookie sirve para la lectura ya existente', async (t) => {
  const { entorno, llamadas } = preparar(t);
  const vieja = { ...entorno, FARO_EPOCA_CALCULO: undefined };
  const tradicional = await worker.fetch(entrada(), vieja);
  assert.equal(tradicional.status, EXITO);
  assert.deepEqual(llamadas.splice(0), ['/recorrido/intento', '/portal/disponible', '/portal/registrar']);
  const nueva = await worker.fetch(entrada(), entorno);
  assert.equal(nueva.status, tradicional.status);
  assert.deepEqual(await nueva.json(), await tradicional.json());
  assert.deepEqual(llamadas.splice(0), [RUTA_ENTRADA_DURABLE]);
  const cookie = (r: Response) => r.headers.get('set-cookie')?.split('; ', 2);
  assert.equal(cookie(nueva)?.[1], cookie(tradicional)?.[1]);
  assert.match(nueva.headers.get('set-cookie') ?? '', /Path=\/; Max-Age=3600; Secure; HttpOnly; SameSite=Strict$/);
  const actual = await worker.fetch(sesionActual(cookie(nueva)?.[0] ?? ''), entorno);
  assert.equal(actual.status, EXITO);
  assert.deepEqual(await actual.json(), { portal: true });
});

test('la cuota común no se reinicia al cambiar de fachada y un encabezado público no puede suplantar su origen', async (t) => {
  const { entorno, llamadas, db } = preparar(t);
  const clon = { ...entorno };
  const cruzada = entrada(CLAVE, 'https://otro.example', {
    'x-faro-origen-del-portal': 'https://otro.example',
    'x-faro-epoca-del-portal': EPOCA,
  });
  assert.equal((await worker.fetch(cruzada, entorno)).status, PROHIBIDO);
  assert.equal(sesiones(db), 0);
  for (let intento = 0; intento < MAX_INTENTOS; intento++) {
    const errada = await worker.fetch(entrada('clave-incorrecta'), intento % 2 === 0 ? entorno : clon);
    assert.equal(errada.status, PROHIBIDO);
    assert.equal(errada.headers.get('set-cookie'), SIN_COOKIE);
  }
  const limitada = await worker.fetch(entrada(), entorno);
  assert.equal(limitada.status, CUOTA);
  assert.equal(limitada.headers.get('retry-after'), '900');
  assert.equal(sesiones(db), 0);
  assert.deepEqual(llamadas, Array(MAX_INTENTOS + 2).fill(RUTA_ENTRADA_DURABLE));
});

test('una época incompatible y una ruta privada solicitada públicamente no crean una sesión', async (t) => {
  const { entorno, actor, llamadas, db } = preparar(t, { epoca: OTRA_EPOCA });
  const entradaVieja = await worker.fetch(entrada(), entorno);
  assert.equal(entradaVieja.status, NO_DISPONIBLE);
  assert.equal(entradaVieja.headers.get('set-cookie'), SIN_COOKIE);
  assert.deepEqual(llamadas.splice(0), [RUTA_ENTRADA_DURABLE]);
  const url = ORIGEN + RUTA_ENTRADA_DURABLE;
  const privada = new Request(url, { method: 'POST', body: `usuario=Faro&clave=${CLAVE}` });
  assert.equal((await worker.fetch(privada, entorno)).status, PROHIBIDO);
  const sinAnclaje = new Request(ORIGEN_DEL_REGISTRO + RUTA_ENTRADA_DURABLE, { method: 'POST' });
  assert.equal((await actor.fetch(sinAnclaje)).status, NO_DISPONIBLE);
  assert.deepEqual(llamadas, []);
  assert.equal(sesiones(db), 0);
});

test('si se pierde respuesta después de registrar, el frontal devuelve 503 sin volver a consumir ni emitir sesión', async (t) => {
  const { entorno, llamadas, db } = preparar(t, { perder: true });
  const perdida = await worker.fetch(entrada(), entorno);
  assert.equal(perdida.status, NO_DISPONIBLE);
  assert.equal(perdida.headers.get('set-cookie'), SIN_COOKIE);
  assert.deepEqual(llamadas, [RUTA_ENTRADA_DURABLE]);
  assert.equal(sesiones(db), 1);
});

test('la autoridad verifica token, caducidad y revocación en una sola lectura privada', async (t) => {
  const ahora = Date.now();
  const reloj = t.mock.method(Date, 'now', () => ahora);
  const { entorno, llamadas } = preparar(t);
  const login = await worker.fetch(entrada(), entorno);
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  const token = cookie.slice('__Host-faro-portal='.length);
  const consultar = (valor: string, env = entorno) =>
    consultarSesionPortal(env.REGISTRO_SOCIOS, env, valor, new AbortController().signal);
  assert.equal(await consultar(token), true);
  const punto = token.lastIndexOf('.') + 1;
  const manipulado = token.slice(0, punto) + (token[punto] === 'A' ? 'B' : 'A') + token.slice(punto + 1);
  assert.equal(await consultar(manipulado), false);
  reloj.mock.mockImplementation(() => ahora + VIDA_COOKIE_MS);
  assert.equal(await consultar(token), false);
  reloj.mock.mockImplementation(() => ahora);
  const salir = await worker.fetch(
    new Request(`${ORIGEN}/acceso-web/salir`, {
      method: 'POST',
      headers: { origin: ORIGEN, cookie },
    }),
    entorno,
  );
  assert.equal(salir.status, EXITO);
  assert.equal(await consultar(token), false);
  assert.deepEqual(llamadas, [
    RUTA_ENTRADA_DURABLE,
    RUTA_CONSULTA_PORTAL,
    RUTA_CONSULTA_PORTAL,
    RUTA_CONSULTA_PORTAL,
    '/portal/revocar',
    RUTA_CONSULTA_PORTAL,
  ]);
});

test('la fachada REST omite ambos objetos sin cookie o con duplicados', async (t) => {
  const { entorno, llamadas } = preparar(t);
  for (const cookie of ['otra=contenido', '__Host-faro-portal=a; __Host-faro-portal=b']) {
    const respuesta = await worker.fetch(new Request(`${ORIGEN}/api/cursos`, { headers: { cookie } }), entorno);
    assert.equal(respuesta.status, PROHIBIDO);
    assert.equal(respuesta.headers.get('x-faro-portal'), 'privado');
  }
  assert.deepEqual(llamadas, []);
});

test('solo el rechazo exacto del actor anterior recupera la verificación anterior', async (t) => {
  let anterior = true;
  const { entorno, llamadas } = preparar(t, {
    consulta: () =>
      anterior ? Response.json({ error: 'solicitud_invalida' }, { status: 400 }) : new Response(null, { status: 204 }),
  });
  const login = await worker.fetch(entrada(), entorno);
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  llamadas.length = 0;
  // La fuente sin empaquetar carece de huella de cálculo. La autorización se acredita por el actor consultado.
  const pedir = (valor: string) =>
    worker.fetch(new Request(`${ORIGEN}/api/cursos`, { headers: { cookie: valor } }), entorno);
  assert.equal((await pedir(cookie)).status, NO_DISPONIBLE);
  assert.deepEqual(llamadas.splice(0), [RUTA_CONSULTA_PORTAL, '/portal/activa']);
  assert.equal((await pedir(`${cookie}A`)).status, PROHIBIDO);
  assert.deepEqual(llamadas.splice(0), [RUTA_CONSULTA_PORTAL]);
  anterior = false;
  assert.equal((await pedir(cookie)).status, NO_DISPONIBLE);
  assert.deepEqual(llamadas, [RUTA_CONSULTA_PORTAL]);
});

test('un 403 privado con flujo vacío conserva la denegación del portal', async (t) => {
  const { entorno, llamadas } = preparar(t, {
    consulta: () =>
      new Response(new Uint8Array(0), {
        status: PROHIBIDO,
        headers: { 'x-faro-consulta-del-portal': '1' },
      }),
  });
  const entradaPortal = await worker.fetch(entrada(), entorno);
  const cookie = entradaPortal.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  const r = await worker.fetch(new Request(`${ORIGEN}/api/cursos`, { headers: { cookie } }), entorno);
  assert.equal(r.status, PROHIBIDO);
  assert.equal(r.headers.get('x-faro-portal'), 'privado');
  assert.deepEqual(llamadas, [RUTA_ENTRADA_DURABLE, RUTA_CONSULTA_PORTAL]);
});

test('un corte del registro con una cookie de firma ajena conserva el 403 del portal sin consultar el cálculo', async (t) => {
  const { entorno, llamadas } = preparar(t, {
    consulta: () => {
      throw new Error('Transporte del registro interrumpido');
    },
  });
  const login = await worker.fetch(entrada(), entorno);
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  const punto = cookie.lastIndexOf('.') + 1;
  const ajena = cookie.slice(0, punto) + (cookie[punto] === 'A' ? 'B' : 'A') + cookie.slice(punto + 1);
  const pedir = (valor: string) =>
    worker.fetch(new Request(`${ORIGEN}/api/cursos`, { headers: { cookie: valor } }), entorno);
  assert.equal((await pedir(ajena)).status, PROHIBIDO);
  assert.equal((await pedir(cookie)).status, NO_DISPONIBLE);
  assert.deepEqual(llamadas, [RUTA_ENTRADA_DURABLE, RUTA_CONSULTA_PORTAL, RUTA_CONSULTA_PORTAL]);
});
