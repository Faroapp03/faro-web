/** La salud, las fichas y la búsqueda léxica solo preparan los datos que necesitan en el aislado. */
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

/** El principal administrado de producción: la API montada detrás del panel. */
function entorno() {
  const db = new DatabaseSync(':memory:');
  const variables: Record<string, unknown> = {
    FARO_ADMINISTRACION: 'si',
    FARO_ADMIN_ORIGEN: ORIGEN,
    FARO_ADMIN_ACCESS_EQUIPO: 'equipo-prueba',
    FARO_ADMIN_ACCESS_AUD: 'panel',
    FARO_SECRETO_FIRMA: 'firma y credencial sintetica de mas de treinta y dos caracteres',
  };
  let durable: AccesoPublicoDurable | undefined;
  const env = {
    ...variables,
    ASSETS: { fetch: async () => new Response('estático', { status: 404 }) },
    REGISTRO_SOCIOS: {
      idFromName: (nombre: string) => nombre,
      get: () => ({
        fetch: async (peticion: Request) => {
          durable ??= new AccesoPublicoDurable(estadoSqlite(db), variables as VariablesDelEntorno);
          return durable.fetch(peticion);
        },
      }),
    },
  };
  return { db, env };
}

function pedir(ruta: string) {
  return new Request(`${ORIGEN}${ruta}`, {
    headers: { [CABECERA_CONTRATO]: String(CONTRATO_API), 'cf-connecting-ip': '198.51.100.20' },
  });
}

/** Las partes del paquete que alguna petición ya ha leído: su acceso perezoso se ha sustituido por el valor. */
function partesLeidas(): string[] {
  return Object.entries(Object.getOwnPropertyDescriptors(PAQUETE))
    .filter(([, descriptor]) => descriptor.get === undefined)
    .map(([parte]) => parte);
}

test('el Worker carga el catálogo al consultar y el índice léxico al buscar', async (t) => {
  const { db, env } = entorno();
  t.after(() => db.close());

  await t.test('/api/salud no lee ninguna parte del paquete', async () => {
    assert.deepEqual(partesLeidas(), [], 'el aislado empieza sin leer el paquete');
    const respuesta = await worker.fetch(pedir('/api/salud'), env);
    assert.equal(respuesta.status, EXITO);
    assert.equal(objeto(await respuesta.json()).estado, 'ok');
    assert.equal(respuesta.headers.get('cache-control'), 'no-store');
    assert.deepEqual(partesLeidas(), []);
  });

  await t.test('la ficha de un grupo lee ESCO y sus fuentes factuales', async () => {
    const respuesta = await worker.fetch(pedir('/api/grupos/4224'), env);
    assert.equal(respuesta.status, EXITO);
    assert.equal(objeto(await respuesta.json()).isco08, '4224');
    assert.deepEqual(partesLeidas().sort(), ['clasificaciones', 'esco', 'oit', 'textos']);
  });

  await t.test('el texto encuentra una ocupación del grupo y carga los datos de búsqueda', async () => {
    const antes = new Set(partesLeidas());
    const ruta = `/api/ocupaciones?${new URLSearchParams({ q: 'recepcionista de hotel' })}`;
    const respuesta = await worker.fetch(pedir(ruta), env);
    assert.equal(respuesta.status, EXITO);
    const { candidatas } = objeto(await respuesta.json());
    assert.ok(Array.isArray(candidatas));
    assert.ok(candidatas.some((candidata: unknown) => objeto(candidata).esco === '4224.1'));
    const nuevas = partesLeidas().filter((parte) => !antes.has(parte));
    assert.deepEqual(nuevas.sort(), ['catalan', 'eures', 'ocupados']);
  });
});
