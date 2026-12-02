import { rutaDePrueba } from './prueba-reserva.mjs';

const nombreOriginal = 'consultas-v1';
const ranuras = ['A', 'B'];
const porActivos = new WeakMap();
const porEspacio = new WeakMap();

export function idDeRanura(espacio, ranura) {
  if (!ranuras.includes(ranura)) {
    throw new Error('Ranura desconocida');
  }
  return espacio.idFromName(`faro-pareja-${ranura}-${nombreOriginal}`);
}

export function ranuraDelObjeto(espacio, id) {
  for (const ranura of ranuras) {
    if (idDeRanura(espacio, ranura).equals(id)) {
      return ranura;
    }
  }
  // El actor histórico puede recibir peticiones durante el primer relevo.
  return espacio.idFromName(nombreOriginal).equals(id) ? 'A' : undefined;
}

export function espacioDeRanura(espacio, ranura) {
  let adaptadores = porEspacio.get(espacio);
  if (!adaptadores) {
    adaptadores = new Map();
    porEspacio.set(espacio, adaptadores);
  }
  if (!adaptadores.has(ranura)) {
    const propio = idDeRanura(espacio, ranura);
    adaptadores.set(ranura, {
      idFromName(nombre) {
        if (nombre !== nombreOriginal) {
          throw new Error('Nombre ajeno al objeto de cálculo');
        }
        return propio;
      },
      get(id) {
        if (!propio.equals(id)) {
          throw new Error('Identidad ajena a la ranura de cálculo');
        }
        return espacio.get(id);
      },
    });
  }
  return adaptadores.get(ranura);
}

export function rutaReservada(peticion) {
  try {
    const ruta = decodeURIComponent(new URL(peticion.url).pathname).replace(/\/{2,}/g, '/');
    return (
      /^\/(A|B)\/assets(\/|$)/.test(ruta) ||
      ruta === rutaDePrueba ||
      ruta.split('/').some((parte) => parte === '..' || parte.includes('\\'))
    );
  } catch {
    return true;
  }
}

export function activosDeRanura(activos, ranura) {
  let adaptadoresActivos = porActivos.get(activos);
  if (!adaptadoresActivos) {
    adaptadoresActivos = new Map();
    porActivos.set(activos, adaptadoresActivos);
  }
  if (!adaptadoresActivos.has(ranura)) {
    adaptadoresActivos.set(ranura, {
      fetch(peticion) {
        if (rutaReservada(peticion)) {
          return Promise.resolve(new Response(null, { status: 404 }));
        }
        const url = new URL(peticion.url);
        url.pathname = `/${ranura}/assets${url.pathname}`;
        return activos.fetch(new Request(url, peticion));
      },
    });
  }
  return adaptadoresActivos.get(ranura);
}
