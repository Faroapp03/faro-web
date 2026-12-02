import A, { AccesoPublicoDurable, ConsultasDurable as CalculoA } from './A/worker.mjs';
import B, { ConsultasDurable as CalculoB } from './B/worker.mjs';
import { coincidePrueba, esPruebaPrivada, pedirPrueba, probarActivos } from './prueba-reserva.mjs';
import { pruebas } from './pruebas-selladas.mjs';
import { activosDeRanura, espacioDeRanura, idDeRanura, ranuraDelObjeto, rutaReservada } from './ranuras.mjs';
import { ranuraActiva } from './selector.mjs';

export { AccesoPublicoDurable };

function entorno(env, ranura) {
  const { CURSOS_A, CURSOS_B, CALCULO_CONSULTAS, ASSETS, ...comunes } = env;
  return {
    ...comunes,
    CURSOS: ranura === 'A' ? CURSOS_A : CURSOS_B,
    CALCULO_CONSULTAS: espacioDeRanura(CALCULO_CONSULTAS, ranura),
    ASSETS: activosDeRanura(ASSETS, ranura),
  };
}

async function comprobarReserva(env, autoridad, signal) {
  const ranura = ranuraActiva === 'A' ? 'B' : 'A';
  const identidad = pruebas[ranura];
  const { versionIdPrincipal, versionIdCursos, huellaPaquete, sha256ManifiestoPaquete, sha256Artefacto } = autoridad;
  if (
    env.CF_VERSION_METADATA?.id !== versionIdPrincipal ||
    identidad.huellaPaquete !== huellaPaquete ||
    identidad.sha256ManifiestoPaquete !== sha256ManifiestoPaquete ||
    identidad.sha256Artefacto !== sha256Artefacto
  ) {
    return false;
  }
  const espacio = env.CALCULO_CONSULTAS;
  const calculo = espacio.get(idDeRanura(espacio, ranura));
  const cursos = ranura === 'A' ? env.CURSOS_A : env.CURSOS_B;
  const [delPrincipal, deCursos] = await Promise.all([
    pedirPrueba(calculo, versionIdPrincipal, signal).then((r) => coincidePrueba(r, identidad, versionIdPrincipal)),
    pedirPrueba(cursos, versionIdCursos, signal).then((r) => coincidePrueba(r, identidad, versionIdCursos)),
  ]);
  return delPrincipal && deCursos;
}

async function comprobarPuente(env, pin, versionId, signal) {
  if (pin.ranura !== ranuraActiva || env.CF_VERSION_METADATA?.id !== versionId) {
    return false;
  }
  const espacio = env.CALCULO_CONSULTAS;
  const trabajos = ['A', 'B'].map(async (ranura) => {
    const identidad = pruebas[ranura];
    const entrega = pin.ranuras[ranura];
    if (
      identidad.huellaPaquete !== entrega.huellaPaquete ||
      identidad.sha256ManifiestoPaquete !== entrega.sha256ManifiestoPaquete ||
      identidad.sha256Artefacto !== entrega.sha256Artefacto
    ) {
      return false;
    }
    const calculo = espacio.get(idDeRanura(espacio, ranura));
    const cursos = ranura === 'A' ? env.CURSOS_A : env.CURSOS_B;
    const resultado = await Promise.all([
      pedirPrueba(calculo, versionId, signal).then((r) => coincidePrueba(r, identidad, versionId)),
      pedirPrueba(cursos, pin.cursos.versionId, signal).then((r) => coincidePrueba(r, identidad, pin.cursos.versionId)),
    ]);
    return resultado.every(Boolean);
  });
  return (await Promise.all(trabajos)).every(Boolean);
}

export class ConsultasDurable {
  constructor(ctx, env) {
    const ranura = ranuraDelObjeto(env.CALCULO_CONSULTAS, ctx.id);
    if (ranura) {
      const Calculo = ranura === 'A' ? CalculoA : CalculoB;
      const recursos = entorno(env, ranura);
      this.calculo = new Calculo(ctx, recursos);
      this.probar = (peticion) => probarActivos(peticion, recursos, pruebas[ranura]);
    }
  }

  fetch(peticion) {
    if (this.probar && esPruebaPrivada(peticion)) {
      return this.probar(peticion);
    }
    return this.calculo ? this.calculo.fetch(peticion) : new Response(null, { status: 503 });
  }
}

const worker = ranuraActiva === 'A' ? A : B;
export default {
  fetch(peticion, env, ctx) {
    if (rutaReservada(peticion)) {
      return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
    }
    const recursos = entorno(env, ranuraActiva);
    if (new URL(peticion.url).pathname === '/mantenimiento/construccion') {
      recursos.COMPROBAR_RESERVA = (autoridad, signal) => comprobarReserva(env, autoridad, signal);
      recursos.COMPROBAR_PUENTE = (pin, versionId, signal) => comprobarPuente(env, pin, versionId, signal);
    }
    return worker.fetch(peticion, recursos, ctx);
  },
  scheduled(evento, env, ctx) {
    return worker.scheduled(evento, entorno(env, ranuraActiva), ctx);
  },
};
