import assert from 'node:assert/strict';
import { test } from 'node:test';
import { consultarSesionPortal } from '../../src/plataforma/acceso-publico/consulta-portal-durable.ts';
import { PLAZO_CLIENTE_MS } from '../../src/plataforma/acceso-publico/durable-limites.ts';
import { NOMBRE_DEL_REGISTRO } from '../../src/plataforma/acceso-publico/entrada-portal-durable.ts';
import { COOKIE, cookieNueva } from '../../src/plataforma/sesion-del-portal.ts';

const ENTORNO = {
  FARO_SESION_PORTAL: 'firma-sintetica-independiente-del-registro',
  FARO_EPOCA_CALCULO: '87654321-4321-4321-8321-876543210000',
};
const PLAZO_EXTRA_MS = 1000;
const VIDA_MS = 3_600_000;
const ACTIVA = 204;
const REVOCADA = 403;
const NO_DISPONIBLE = 503;
const CORRECTA = new AbortController().signal;
const veredicto = (estado: number) =>
  new Response(null, { status: estado, headers: { 'x-faro-consulta-del-portal': '1' } });

async function token(firma = ENTORNO.FARO_SESION_PORTAL, ahora = Date.now()) {
  const { cookie } = await cookieNueva(firma, ahora);
  return cookie.slice(COOKIE.length + 1, cookie.indexOf(';'));
}

function transporte(lectura: (numero: number, peticion: Request) => Promise<Response>) {
  const usados: number[] = [];
  let stubs = 0;
  const espacio = {
    idFromName: (nombre: string) => {
      assert.equal(nombre, NOMBRE_DEL_REGISTRO);
      return nombre;
    },
    get: (id: unknown) => {
      assert.equal(id, NOMBRE_DEL_REGISTRO);
      const numero = ++stubs;
      return {
        fetch: (peticion: Request) => {
          usados.push(numero);
          return lectura(numero, peticion);
        },
      };
    },
  };
  return {
    usados,
    consultar: (valor: string, signal = CORRECTA) => consultarSesionPortal(espacio, ENTORNO, valor, signal),
    espacio,
  };
}

test('una firma ajena o una fecha vencida dan denegación aun si se pierde el transporte', async () => {
  const caida = Object.assign(new Error('Transporte de prueba'), { retryable: true });
  const fallo = async () => {
    throw caida;
  };
  const vencida = await token(ENTORNO.FARO_SESION_PORTAL, Date.now() - VIDA_MS);
  for (const invalida of [await token('otra-firma-del-portal-que-no-coincide'), vencida, 'truncada']) {
    const a = transporte(fallo);
    assert.equal(await a.consultar(invalida), false);
    assert.deepEqual(a.usados, [1]);
  }
  const a = transporte(fallo);
  await assert.rejects(consultarSesionPortal(a.espacio, { ...ENTORNO, FARO_SESION_PORTAL: '' }, vencida, CORRECTA));
  assert.deepEqual(a.usados, [1]);
});

test('la autoridad decide sobre un token firmado, también al reabrir el enlace tras un corte transitorio', async () => {
  const valor = await token();
  for (const estado of [ACTIVA, REVOCADA]) {
    const a = transporte(async (numero) => {
      if (numero === 1) {
        throw Object.assign(new Error('Relevo'), { retryable: true });
      }
      return veredicto(estado);
    });
    assert.equal(await a.consultar(valor), estado === ACTIVA);
    assert.deepEqual(a.usados, [1, 2]);
  }
});

test('un segundo fallo cierra la consulta y una sobrecarga o un error sin marca no se repiten', async () => {
  const valor = await token();
  for (const [causa, intentos] of [
    [{ retryable: true }, [1, 2]],
    [{ overloaded: true, retryable: true }, [1]],
    [{}, [1]],
  ] as const) {
    const a = transporte(async () => {
      throw Object.assign(new Error('Transporte'), causa);
    });
    await assert.rejects(a.consultar(valor));
    assert.deepEqual(a.usados, intentos);
  }
  for (const respuesta of [veredicto(NO_DISPONIBLE), new Response(null, { status: ACTIVA })]) {
    const a = transporte(async () => respuesta);
    await assert.rejects(a.consultar(valor));
    assert.deepEqual(a.usados, [1]);
  }
});

test('una retirada previa o durante el transporte impide seguir y nunca concede la sesión', async () => {
  const valor = await token();
  const control = new AbortController();
  const a = transporte(async () => {
    control.abort();
    return veredicto(ACTIVA);
  });
  await assert.rejects(a.consultar(valor, AbortSignal.abort()));
  assert.deepEqual(a.usados, []);
  await assert.rejects(a.consultar(valor, control.signal));
  assert.deepEqual(a.usados, [1]);
  const retirada = new AbortController();
  const b = transporte(async () => {
    retirada.abort(new DOMException('Plazo del solicitante', 'TimeoutError'));
    throw Object.assign(new Error('Interrupción'), { retryable: true });
  });
  await assert.rejects(b.consultar(valor, retirada.signal), { name: 'TimeoutError' });
  assert.deepEqual(b.usados, [1]);
});

test('el plazo propio permite una segunda lectura y el segundo plazo termina incluso si el enlace ignora la señal', async (t) => {
  const valor = await token();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const primera = Promise.withResolvers<void>();
  const segunda = Promise.withResolvers<void>();
  const senales: AbortSignal[] = [];
  const a = transporte(async (numero, peticion) => {
    senales.push(peticion.signal);
    (numero === 1 ? primera : segunda).resolve();
    return new Promise<Response>(() => {});
  });
  const resultado = assert.rejects(a.consultar(valor));
  await primera.promise;
  t.mock.timers.tick(PLAZO_CLIENTE_MS);
  await segunda.promise;
  assert.equal(senales[0]?.aborted, true);
  t.mock.timers.tick(PLAZO_EXTRA_MS);
  await resultado;
  assert.equal(senales[1]?.aborted, true);
  assert.deepEqual(a.usados, [1, 2]);
});

test('una firma ajena con el enlace sin respuesta da denegación al vencer el plazo original', async (t) => {
  const ajena = await token('otra-firma-del-portal-que-no-coincide');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const entrada = Promise.withResolvers<void>();
  const a = transporte(async () => {
    entrada.resolve();
    return new Promise<Response>(() => {});
  });
  const resultado = a.consultar(ajena);
  await entrada.promise;
  t.mock.timers.tick(PLAZO_CLIENTE_MS);
  assert.equal(await resultado, false);
  assert.deepEqual(a.usados, [1]);
});
