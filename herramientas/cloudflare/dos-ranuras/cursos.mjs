import { WorkerEntrypoint } from 'cloudflare:workers';
import A, { CursosDurable as CalculoA } from './A/worker.mjs';
import B, { CursosDurable as CalculoB } from './B/worker.mjs';
import { esPruebaPrivada, probarActivos } from './prueba-reserva.mjs';
import { pruebas } from './pruebas-selladas.mjs';
import { activosDeRanura, espacioDeRanura, idDeRanura, ranuraDelObjeto, rutaReservada } from './ranuras.mjs';

function entorno(env, ranura) {
  const { CALCULO_CURSOS, ASSETS, FARO_EPOCA_CALCULO, CF_VERSION_METADATA } = env;
  return {
    FARO_EPOCA_CALCULO,
    CF_VERSION_METADATA,
    CALCULO_CURSOS: espacioDeRanura(CALCULO_CURSOS, ranura),
    ASSETS: activosDeRanura(ASSETS, ranura),
  };
}

export class CursosDurable {
  constructor(ctx, env) {
    const ranura = ranuraDelObjeto(env.CALCULO_CURSOS, ctx.id);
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

function responder(peticion, env, ranura) {
  if (rutaReservada(peticion)) {
    return new Response(null, { status: 404 });
  }
  const worker = ranura === 'A' ? A : B;
  return worker.fetch(peticion, entorno(env, ranura));
}

function responderServicio(peticion, env, ranura) {
  if (esPruebaPrivada(peticion)) {
    const espacio = env.CALCULO_CURSOS;
    return espacio.get(idDeRanura(espacio, ranura)).fetch(peticion);
  }
  return responder(peticion, env, ranura);
}

export class ServicioA extends WorkerEntrypoint {
  fetch(peticion) {
    return responderServicio(peticion, this.env, 'A');
  }
}

export class ServicioB extends WorkerEntrypoint {
  fetch(peticion) {
    return responderServicio(peticion, this.env, 'B');
  }
}

// El binding privado CURSOS del principal previo usa la ranura A durante el primer relevo.
export default {
  fetch(peticion, env) {
    return responder(peticion, env, 'A');
  },
};
