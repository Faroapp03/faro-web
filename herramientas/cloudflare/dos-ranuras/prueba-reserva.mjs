const origen = 'https://faro-reserva.invalid';
export const rutaDePrueba = '/_faro-reserva/comprobar';
const destino = origen + rutaDePrueba;
const baseHexadecimal = 16;
const versionEsperada = 'x-faro-reserva-version';
const cifrado = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

export function esPruebaPrivada(peticion) {
  return peticion.url === destino && peticion.method === 'GET' && peticion.body === null;
}

export function pedirPrueba(binding, versionId, signal) {
  const solicitud = new Request(destino, { headers: { [versionEsperada]: versionId }, signal });
  return binding.fetch(solicitud);
}

function cuerpoDePrueba(identidad, versionId) {
  const { huellaPaquete, sha256ManifiestoPaquete, sha256Artefacto } = identidad;
  return { versionId, huellaPaquete, sha256ManifiestoPaquete, sha256Artefacto };
}

async function comprobarArchivo(assets, archivo, signal) {
  const respuesta = await assets.fetch(new Request(origen + archivo.ruta, { signal, redirect: 'manual' }));
  if (!respuesta.ok || respuesta.redirected) {
    await respuesta.body?.cancel();
    return false;
  }
  const bytes = await respuesta.arrayBuffer();
  if (bytes.byteLength !== archivo.bytes) {
    return false;
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(baseHexadecimal).padStart(2, '0')).join('') === archivo.sha256;
}

/** Se ejecuta dentro del actor de la ranura. Solo se consulta el almacén estático de su propio Worker. */
export async function probarActivos(peticion, env, identidad) {
  const versionId = env.CF_VERSION_METADATA?.id;
  const rechazada = () => new Response(null, { status: 503, headers: { 'cache-control': 'no-store' } });
  if (!cifrado.test(versionId ?? '') || peticion.headers.get(versionEsperada) !== versionId) {
    return rechazada();
  }
  try {
    for (const archivo of identidad.archivos) {
      if (!(await comprobarArchivo(env.ASSETS, archivo, peticion.signal))) {
        return rechazada();
      }
    }
    return Response.json(cuerpoDePrueba(identidad, versionId), { headers: { 'cache-control': 'no-store' } });
  } catch {
    return rechazada();
  }
}

export async function coincidePrueba(respuesta, identidad, versionId) {
  if (!respuesta.ok) {
    await respuesta.body?.cancel();
    return false;
  }
  try {
    const datos = await respuesta.json();
    const esperado = cuerpoDePrueba(identidad, versionId);
    return (
      datos &&
      Object.keys(datos).length === Object.keys(esperado).length &&
      Object.entries(esperado).every(([clave, valor]) => datos[clave] === valor)
    );
  } catch {
    return false;
  }
}
