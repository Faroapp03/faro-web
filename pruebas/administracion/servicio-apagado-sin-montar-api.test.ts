/**
 * Un servicio que el panel apaga se responde sin montar la API: ni el buscador ni ninguna parte del paquete de datos.
 *
 * En Cloudflare, montar la API en un aislado nuevo cuesta cientos de milisegundos de CPU (prepara el buscador de
 * ocupaciones). Si eso se hace para responder «servicio no habilitado», cada aislado nuevo gasta ese presupuesto en
 * una respuesta que no lo necesita. Cada parte del paquete se lee la primera vez que se pide (paquete.ts): mientras no
 * se lee, su propiedad sigue siendo un acceso perezoso, y eso deja comprobar qué ha tocado cada petición.
 *
 * Este archivo corre en su propio proceso, con el aislado sin API: el orden de las pruebas importa y la última
 * monta la API a propósito, como contraste.
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { CABECERA_CONTRATO, CONTRATO_API } from '../../src/api/metadatos-http.ts';
import type { VariablesDelEntorno } from '../../src/comun/entorno.ts';
import { AccesoPublicoDurable, type EstadoAccesoPublicoDurable } from '../../src/plataforma/acceso-publico/durable.ts';
import type { ValorSql } from '../../src/plataforma/acceso-publico/sqlite.ts';
import { PAQUETE } from '../../src/plataforma/cloudflare/paquete.ts';
import worker from '../../src/plataforma/cloudflare/worker.ts';
import { alarmaDurableDePrueba } from '../ayudas/alarma-durable.ts';
import { objeto } from '../ayudas/objeto-json.ts';

const ORIGEN = 'https://panel.example';
const SECRETO = 'firma y credencial sintetica de mas de treinta y dos caracteres';
const AUSENTE = 404;
const PROHIBIDO = 403;
const NO_DISPONIBLE = 503;
const EXITO = 200;

function estadoSqlite(db: DatabaseSync): EstadoAccesoPublicoDurable {
  return {
    storage: {
      ...alarmaDurableDePrueba(),
      sql: { exec: (sql: string, ...valores: ValorSql[]) => ({ toArray: () => db.prepare(sql).all(...valores) }) },
      transactionSync: <T>(accion: () => T): T => {
        db.exec('BEGIN IMMEDIATE');
        try {
          const valor = accion();
          db.exec('COMMIT');
          return valor;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      },
    },
  };
}

/** El principal administrado, con MCP, A2A y la API de socios apagados (la política inicial del panel). */
function entorno(cambios: Record<string, unknown> = {}) {
  const db = new DatabaseSync(':memory:');
  const disponibilidad = { caido: false };
  const variables: Record<string, unknown> = {
    FARO_ADMINISTRACION: 'si',
    FARO_ADMIN_ORIGEN: ORIGEN,
    FARO_ADMIN_ACCESS_EQUIPO: 'equipo-prueba',
    FARO_ADMIN_ACCESS_AUD: 'panel',
    FARO_SECRETO_FIRMA: SECRETO,
    ...cambios,
  };
  let durable: AccesoPublicoDurable | undefined;
  const env = {
    ...variables,
    ASSETS: { fetch: async () => new Response('estático', { status: AUSENTE }) },
    REGISTRO_SOCIOS: {
      idFromName: (nombre: string) => nombre,
      get: () => ({
        fetch: async (peticion: Request) => {
          if (disponibilidad.caido) {
            throw new Error('fallo sintético del binding');
          }
          durable ??= new AccesoPublicoDurable(estadoSqlite(db), variables as VariablesDelEntorno);
          return durable.fetch(peticion);
        },
      }),
    },
  };
  return { db, env, disponibilidad };
}

function llamar(ruta: string, metodo = 'POST') {
  return new Request(`${ORIGEN}${ruta}`, {
    method: metodo,
    ...(metodo === 'POST' ? { body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) } : {}),
    headers: {
      'content-type': 'application/json',
      [CABECERA_CONTRATO]: String(CONTRATO_API),
      'cf-connecting-ip': '198.51.100.20',
    },
  });
}

/** Las partes del paquete que alguna petición ya ha leído: su acceso perezoso se ha sustituido por el valor. */
function partesLeidas(): string[] {
  return Object.entries(Object.getOwnPropertyDescriptors(PAQUETE))
    .filter(([, descriptor]) => descriptor.get === undefined)
    .map(([parte]) => parte);
}

async function codigoDelProblema(respuesta: Response): Promise<string> {
  return String(objeto(await respuesta.json()).error);
}

test('MCP, A2A y su tarjeta apagados responden su 404 sin leer ninguna parte del paquete', async () => {
  const f = entorno();
  try {
    assert.deepEqual(partesLeidas(), [], 'el aislado empieza sin leer el paquete');
    for (const [ruta, metodo] of [
      ['/mcp', 'POST'],
      ['/a2a', 'POST'],
      ['/.well-known/agent-card.json', 'GET'],
    ] as const) {
      const respuesta = await worker.fetch(llamar(ruta, metodo), f.env);
      assert.equal(respuesta.status, AUSENTE, ruta);
      assert.equal(await codigoDelProblema(respuesta), 'ruta_desconocida', ruta);
      assert.equal(respuesta.headers.get('cache-control'), 'no-store', ruta);
      assert.deepEqual(partesLeidas(), [], `${ruta} no prepara el buscador ni lee datos`);
    }
  } finally {
    f.db.close();
  }
});

test('con la autoridad del panel caída, MCP responde el 503 propio sin leer el paquete', async () => {
  const f = entorno();
  f.disponibilidad.caido = true;
  try {
    const respuesta = await worker.fetch(llamar('/mcp'), f.env);
    assert.equal(respuesta.status, NO_DISPONIBLE);
    assert.equal(await codigoDelProblema(respuesta), 'no_configurado');
    assert.deepEqual(partesLeidas(), []);
  } finally {
    f.db.close();
  }
});

test('el cerrojo de Access sigue antes que la política: sin sesión, 403 y sin leer el paquete', async () => {
  // El despliegue de pruebas con relatos ficticios es el único que cierra la API detrás de Access (cerrojo-access.ts).
  const f = entorno({
    FARO_ACCESS_DECLARACION: 'pruebas-con-relatos-ficticios',
    FARO_ACCESS_EQUIPO: 'equipo-prueba.cloudflareaccess.com',
    FARO_ACCESS_AUD: 'publica',
  });
  try {
    const respuesta = await worker.fetch(llamar('/mcp'), f.env);
    assert.equal(respuesta.status, PROHIBIDO);
    assert.deepEqual(partesLeidas(), []);
  } finally {
    f.db.close();
  }
});

test('contraste: una ruta de la API que sí trabaja monta la API y lee el paquete', async () => {
  const f = entorno();
  try {
    const respuesta = await worker.fetch(llamar('/api/grupos/4224', 'GET'), f.env);
    assert.equal(respuesta.status, EXITO);
    assert.ok(partesLeidas().length > 0, 'la detección distingue una petición que monta la API');
  } finally {
    f.db.close();
  }
});
