// Ensayo: las firmas del manifiesto en un navegador real, con dos construcciones del mismo árbol: una sin raíz de
// firmas y otra firmada con una raíz de prueba (npm run firmas:prueba -- --siempre npm run construir -- …). Con perfil
// persistente y el mismo servidor de los demás ensayos (fixture.ts):
// - instalación limpia de la web firmada: «Faro verificable» comprueba la firma con la raíz que lleva la web y compara
//   todo lo que nombra el manifiesto, y el motor del dispositivo, que no arranca sin esa firma, responde;
// - sin conexión: el motor vuelve a arrancar y a comprobar la firma desde la copia;
// - actualización de la web sin raíz a la firmada con otra pestaña abierta y a medias, que sigue como estaba; después
//   la versión firmada controla la página, verifica y responde;
// - una web mal firmada (la firma alterada y el service worker con la huella de esa firma, como la publicaría quien no
//   tiene la clave diaria): «Faro verificable» lo dice con su motivo y el motor no responde.
//
//   node pruebas/navegadores/firmas-en-el-navegador.mjs --anterior <dist sin raíz> --artefacto <dist firmada> \
//     [--motor chromium …]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { ESTADO_HTTP } from '../../src/comun/estados-http.ts';
import { TEXTOS_CREDITOS as ES } from '../../web/idiomas/es/creditos.js';
import { versionDelServicio } from '../../web/scripts/version-del-servicio.js';
import { crearFixture } from './fixture.ts';
import {
  abrirPerfil,
  argumentos,
  construccionEnsayada,
  esperarServiceWorkerActivado,
  PLAZO_MS,
  preferenciasDelRecorrido,
  primerMensaje,
  RESPUESTA_DEL_MOTOR,
  servible,
} from './paquete-comun.mjs';

const SERVICIO = 'web/service-worker.js';
const FIRMA = 'web/firmas/manifiesto.firma.json';
const MANIFIESTO = 'web/firmas/manifiesto.json';
const ACTIVAR = 'ACTIVATE_UPDATE';
const CADA_MS = 1000;
/** Lo que se espera a que el motor NO responda con una web mal firmada: varios reintentos de la página (3 s). */
const SIN_RESPUESTA_MS = 15_000;
const CIFRAS_DE_LA_FIRMA = 16;
/** Los últimos mensajes de la consola que se cuentan si falta el del Worker. */
const ULTIMOS_AVISOS = 5;
const POR_UNA_NAVEGACION = /Execution context was destroyed|navigation/u;
/**
 * Los motores en que este ensayo no llega a ver el recorrido sin conexión: en Firefox, con este servidor y perfil, la
 * conversación no se pinta tras cortar la red tampoco con la web sin firmas, así que no dice nada de ellas. Su uso sin
 * conexión lo ensaya copia-en-el-dispositivo.mjs, que pasa en Firefox con la web firmada.
 */
const SIN_RECORRIDO_SIN_CONEXION = new Set(['firefox']);

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
/** El texto de un veredicto o de una firma como lo pinta la página, con sus cifras o su motivo en los huecos. */
const comoTexto = (clave) =>
  new RegExp(`^${ES[clave].replace(/[.*+?^$()|[\]\\]/gu, '\\$&').replace(/\{\w+\}/gu, '.+')}$`, 'u');

/** Una construcción que se cambia por otra sin cambiar de servidor (como actualizacion-sw.mjs). */
function conmutable(inicial) {
  let actual = inicial;
  const de = (campo) => ({ get: () => actual[campo], enumerable: true });
  return Object.defineProperties(
    {
      cambiar: (otra) => {
        actual = otra;
      },
      leer: (ruta) => actual.leer(ruta),
    },
    { worker: de('worker'), fichas: de('fichas'), resumen: de('resumen'), directorio: de('directorio') },
  );
}

/**
 * La misma construcción con la firma del manifiesto alterada (un byte de la firma de la declaración) y el service
 * worker con la huella de esa firma en FIRMAS: se instala como cualquier otra, pero su firma no vale.
 */
function malFirmada(artefacto) {
  const original = artefacto.leer(FIRMA);
  const firma = JSON.parse(original.toString('utf8'));
  const bytes = Buffer.from(firma.declaracion.firmas[0].firma, 'base64');
  bytes[0] ^= 1;
  firma.declaracion.firmas[0].firma = bytes.toString('base64');
  const alterada = Buffer.from(`${JSON.stringify(firma, null, 2)}\n`);
  const servicio = artefacto.leer(SERVICIO).toString('utf8');
  assert.equal(servicio.split(sha(original)).length - 1, 1, 'FIRMAS lleva la huella de la firma publicada');
  const mutado = Buffer.from(servicio.replace(sha(original), sha(alterada)));
  const leer = (ruta) => ({ [FIRMA]: alterada, [SERVICIO]: mutado })[ruta] ?? artefacto.leer(ruta);
  return { ...artefacto, leer };
}

async function aunqueSeRecargue(pagina, funcion, argumento) {
  for (let intento = 0; ; intento += 1) {
    try {
      return await pagina.evaluate(funcion, argumento);
    } catch (error) {
      if (!POR_UNA_NAVEGACION.test(String(error)) || intento * CADA_MS > PLAZO_MS) {
        throw error;
      }
      await pagina.waitForLoadState('load');
    }
  }
}

/**
 * La construcción privada servida como la instalación pública (como copia-en-el-dispositivo.mjs): su Worker, con
 * inicio.html marcado `x-faro-portal: publico`, la marca con que el service worker sirve sin red las navegaciones.
 */
function comoInstalacionPublica(artefacto) {
  const servir = artefacto.worker.default.fetch.bind(artefacto.worker.default);
  const fetch = async (peticion, entorno) => {
    const respuesta = await servir(peticion, entorno);
    if (!respuesta.ok || new URL(peticion.url).pathname !== '/inicio.html') {
      return respuesta;
    }
    const cabeceras = new Headers(respuesta.headers);
    cabeceras.set('x-faro-portal', 'publico');
    return new Response(respuesta.body, { status: respuesta.status, headers: cabeceras });
  };
  return { ...artefacto, worker: { ...artefacto.worker, default: { ...artefacto.worker.default, fetch } } };
}

/** Espera a que la copia del paquete de datos esté entera: su manifiesto es lo último que se guarda. */
async function esperarElPaquete(pagina) {
  await pagina.waitForFunction(
    async () => {
      const copias = (await caches.keys()).filter((nombre) => nombre.startsWith('faro-paquete-'));
      const claves = copias.length === 1 ? await (await caches.open(copias[0])).keys() : [];
      return claves.some((clave) => new URL(clave.url).pathname.endsWith('/manifiesto.json'));
    },
    undefined,
    { timeout: PLAZO_MS, polling: CADA_MS },
  );
}

/** Primera visita: inicio.html, el service worker activo y controlando la página. */
async function instalar(pagina, origen) {
  assert.equal((await pagina.goto(`${origen}/inicio.html`))?.status(), ESTADO_HTTP.correcto);
  await esperarServiceWorkerActivado(pagina);
  await pagina.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: PLAZO_MS });
}

/** Lo que dice «Faro verificable»: su veredicto, lo que dice de la firma y cuántos archivos ha comparado. */
async function verificable(pagina, origen) {
  await pagina.goto(`${origen}/verificable.html`);
  await pagina.locator('#verificable-resultado:not([hidden])').waitFor({ timeout: PLAZO_MS });
  return {
    veredicto: await pagina.locator('#verificable-estado').innerText(),
    firma: await pagina.locator('#verificable-firma').innerText(),
    comparados: await pagina.locator('#verificable-lista li').count(),
  };
}

/** La persona escribe en el recorrido real y el motor del dispositivo responde. */
async function elMotorResponde(pagina, origen) {
  await pagina.goto(`${origen}/recorrido.html`);
  return (await primerMensaje(pagina)).length > 0;
}

/** Lo que guarda el navegador de las firmas: la copia de la web con la huella de la firma en su nombre, y la firma. */
function firmaEnLaCopia(pagina) {
  return aunqueSeRecargue(pagina, async () => ({
    copias: await caches.keys(),
    firma: await fetch('firmas/manifiesto.firma.json', { cache: 'no-store' }).then((respuesta) => respuesta.status),
    version: await fetch('motor/copia-comprobada.json', { cache: 'no-store' })
      .then((respuesta) => respuesta.json())
      .then(({ version }) => version, String),
  }));
}

/** La página pide la versión nueva y la activa si queda en espera; acaba cuando su sonda dice la versión nueva. */
async function actualizarA(pagina, versionNueva) {
  await pagina.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  const limite = Date.now() + PLAZO_MS;
  for (;;) {
    const visto = await aunqueSeRecargue(
      pagina,
      async (tipo) => {
        const registro = await navigator.serviceWorker.getRegistration();
        registro?.waiting?.postMessage({ type: tipo });
        const pendiente = Boolean(registro?.installing || registro?.waiting);
        const sonda = pendiente
          ? null
          : await fetch('motor/copia-comprobada.json', { cache: 'no-store' })
              .then((respuesta) => respuesta.json())
              .then(({ version }) => version, String);
        return { pendiente, sonda, controlada: navigator.serviceWorker.controller !== null };
      },
      ACTIVAR,
    );
    if (visto.controlada && !visto.pendiente && visto.sonda === versionNueva) {
      return;
    }
    assert.ok(Date.now() < limite, `La versión firmada no ha tomado el control: ${JSON.stringify(visto)}`);
    await pagina.waitForTimeout(CADA_MS);
  }
}

/** Un perfil nuevo ante una construcción servida; `hacer` recibe el contexto, el origen y el fixture, y todo se cierra. */
async function conPerfil(motor, artefacto, hacer) {
  const temporal = mkdtempSync(join(realpathSync(tmpdir()), `faro-firmas-${motor}-`));
  mkdirSync(join(temporal, 'app'));
  mkdirSync(join(temporal, 'cache'));
  const fixture = await crearFixture(artefacto);
  try {
    const contexto = await abrirPerfil(motor, temporal, fixture.origen);
    try {
      await contexto.addInitScript(preferenciasDelRecorrido);
      return await hacer(contexto, fixture.origen, fixture);
    } finally {
      await contexto.close();
    }
  } finally {
    await fixture.cerrar();
    rmSync(temporal, { recursive: true, force: true });
  }
}

const opciones = argumentos({ anterior: { type: 'string' } });
assert.ok(opciones.anterior, 'Falta --anterior <dist sin raíz de firmas>');
const sinRaiz = (await servible(resolve(opciones.anterior))).artefacto;
construccionEnsayada(resolve(opciones.anterior));
assert.throws(() => sinRaiz.leer(FIRMA), undefined, '--anterior es una construcción sin firma');

for (const { nombre, carpeta } of opciones.artefactos) {
  construccionEnsayada(carpeta);
  const firmada = (await servible(carpeta)).artefacto;
  const version = versionDelServicio(firmada.leer(SERVICIO).toString('utf8'));
  const huellaDeLaFirma = sha(firmada.leer(FIRMA)).slice(0, CIFRAS_DE_LA_FIRMA);
  const manifiesto = JSON.parse(firmada.leer(MANIFIESTO).toString('utf8'));
  /** Lo que «Faro verificable» tiene que comparar: todo lo del manifiesto menos lo que marca fuera de la copia pública. */
  const publicos = Object.keys(manifiesto.archivos).length - (manifiesto.sin_copia?.length ?? 0);
  for (const motor of opciones.motores) {
    test(`${nombre} en ${motor}: instalación limpia de la web firmada y uso sin conexión`, async () => {
      await conPerfil(motor, comoInstalacionPublica(firmada), async (contexto, origen, fixture) => {
        const pagina = contexto.pages()[0] ?? (await contexto.newPage());
        await instalar(pagina, origen);
        const visto = await verificable(pagina, origen);
        assert.match(visto.veredicto, comoTexto('verificable.veredicto.verificado'));
        assert.equal(visto.firma, ES['verificable.firma.comprobada']);
        assert.equal(visto.comparados, publicos, 'compara todo lo que nombra el manifiesto y se sirve a cualquiera');
        const guardado = await firmaEnLaCopia(pagina);
        assert.equal(guardado.firma, ESTADO_HTTP.correcto);
        assert.ok(
          guardado.copias.some((copia) => copia.endsWith(`:${version}+${huellaDeLaFirma}`)),
          guardado.copias,
        );
        assert.ok(await elMotorResponde(pagina, origen), 'el motor responde con la web firmada');
        if (SIN_RECORRIDO_SIN_CONEXION.has(motor)) {
          return;
        }
        await esperarElPaquete(pagina);
        await contexto.setOffline(true);
        await fixture.apagar();
        assert.ok(await elMotorResponde(pagina, origen), 'sin conexión, el motor vuelve a arrancar y responde');
        const sinRed = await verificable(pagina, origen);
        assert.match(sinRed.veredicto, comoTexto('verificable.veredicto.verificado'));
      });
    });

    test(`${nombre} en ${motor}: de la web sin raíz a la firmada, con otra pestaña abierta`, async () => {
      const servida = conmutable(sinRaiz);
      await conPerfil(motor, servida, async (contexto, origen) => {
        const pagina = contexto.pages()[0] ?? (await contexto.newPage());
        await instalar(pagina, origen);
        const antes = await verificable(pagina, origen);
        // Sin raíz no hay FIRMAS: el service worker no guarda el manifiesto y no sirve nada de firmas/
        // (src/service-worker/comprobado.js), así que con él delante la página no tiene con qué comparar.
        assert.equal(antes.veredicto, ES['verificable.veredicto.sin-manifiesto']);
        assert.equal(antes.firma, ES['verificable.firma.sin-activar']);
        // La otra pestaña, con el recorrido a medias: tiene algo que perder y su Worker es el de la web sin raíz.
        const abierta = await contexto.newPage();
        assert.ok(await elMotorResponde(abierta, origen));
        await abierta.evaluate(() => {
          globalThis.__faroPestanaAbierta = true;
        });
        const mensajes = await abierta.locator('#conversacion .rc-mensaje').count();
        servida.cambiar(firmada);
        await pagina.goto(`${origen}/inicio.html`);
        await actualizarA(pagina, version);
        // La pestaña abierta sigue con su documento y su conversación: no se ha recargado ni ha perdido nada.
        assert.equal(await abierta.evaluate(() => globalThis.__faroPestanaAbierta), true);
        assert.equal(await abierta.locator('#conversacion .rc-mensaje').count(), mensajes);
        const despues = await verificable(pagina, origen);
        assert.match(despues.veredicto, comoTexto('verificable.veredicto.verificado'));
        assert.equal(despues.firma, ES['verificable.firma.comprobada']);
        assert.ok(await elMotorResponde(pagina, origen), 'el motor de la versión firmada responde');
        // Al recargarse, la pestaña abierta pasa a la versión firmada y su motor también responde.
        assert.ok(await elMotorResponde(abierta, origen), 'la pestaña abierta, recargada, usa la versión firmada');
        assert.equal((await firmaEnLaCopia(abierta)).version, version);
      });
    });

    test(`${nombre} en ${motor}: una web mal firmada se rechaza a la vista`, async () => {
      await conPerfil(motor, malFirmada(firmada), async (contexto, origen) => {
        const pagina = contexto.pages()[0] ?? (await contexto.newPage());
        const consola = [];
        contexto.on('console', (mensaje) => consola.push(mensaje.text()));
        await instalar(pagina, origen);
        const visto = await verificable(pagina, origen);
        assert.equal(visto.veredicto, ES['verificable.veredicto.firma-no-valida']);
        assert.equal(visto.firma, ES['verificable.firma.no-valida'].replace('{motivo}', 'firma-no-valida'));
        assert.equal(visto.comparados, 0);
        await pagina.goto(`${origen}/recorrido.html`);
        await pagina.locator('#conversacion .rc-mensaje').first().waitFor({ timeout: PLAZO_MS });
        await pagina.locator('#mensaje').fill('Soy conductor de autobús urbano');
        await pagina.locator('#mensaje').press('Enter');
        await pagina.waitForTimeout(SIN_RESPUESTA_MS);
        assert.equal(
          await pagina.locator(RESPUESTA_DEL_MOTOR).count(),
          0,
          'el motor no responde con una firma que no vale',
        );
        assert.ok(
          consola.some((texto) => texto.includes('el motor del dispositivo no ha podido responder')),
          `el Worker dice por qué no arranca: ${consola.slice(-ULTIMOS_AVISOS).join(' | ')}`,
        );
      });
    });
  }
}
