/**
 * La salud del servicio se responde sin preparar el buscador de ocupaciones.
 *
 * En Cloudflare, preparar el buscador en un aislado nuevo cuesta cientos de milisegundos de CPU (índices de ESCO,
 * catalán y EURES, vectores). La web pide /api/salud para comprobar la sesión y el diagnóstico, y esa respuesta no
 * usa el buscador: se prepara antes de la primera ruta que puede usarlo. Cada parte del paquete se lee la primera vez
 * que se pide (paquete.ts), y eso deja ver qué ha tocado cada petición.
 *
 * Este archivo corre en su propio proceso, con el aislado sin API: el orden de las pruebas importa.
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

test('la primera petición de un aislado a /api/salud responde su estado sin leer ninguna parte del paquete', async () => {
  const f = entorno();
  try {
    assert.deepEqual(partesLeidas(), [], 'el aislado empieza sin leer el paquete');
    const respuesta = await worker.fetch(pedir('/api/salud'), f.env);
    assert.equal(respuesta.status, EXITO);
    const cuerpo = objeto(await respuesta.json());
    assert.equal(cuerpo.estado, 'ok');
    assert.equal(respuesta.headers.get('cache-control'), 'no-store');
    assert.deepEqual(partesLeidas(), [], '/api/salud no prepara el buscador ni lee datos');
  } finally {
    f.db.close();
  }
});

test('después, una ruta que busca sí prepara el buscador y responde con los datos', async () => {
  const f = entorno();
  try {
    const respuesta = await worker.fetch(pedir('/api/grupos/4224'), f.env);
    assert.equal(respuesta.status, EXITO);
    assert.ok(partesLeidas().includes('esco'), 'la ficha del grupo lee ESCO');
    assert.ok(partesLeidas().includes('vectores'), 'el buscador se preparó antes de la ruta');
  } finally {
    f.db.close();
  }
});
