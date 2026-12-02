/** Paquete versionado de los Workers oficiales. Los archivos canónicos conservan su formato y su contenido. */
export const RAIZ_PAQUETE_INTERNO = '/_faro-paquete-interno/';
export function esRutaDePaqueteInterno(ruta: string): boolean {
  try {
    return decodeURIComponent(ruta)
      .replace(/\/{2,}/g, '/')
      .startsWith(RAIZ_PAQUETE_INTERNO);
  } catch {
    return false;
  }
}
const ORIGEN_DEL_BINDING = 'https://paquete.faro.invalid';
export interface BloqueDePaquete {
  readonly nombre: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly archivos: ReadonlyArray<{ readonly nombre: string; readonly bytes: number }>;
}
export interface PaqueteDeActivos {
  readonly huella: string;
  readonly bloques: readonly BloqueDePaquete[];
}
export type LeerActivo = (solicitud: Request) => Promise<Response>;

/** Estructura usada por el Durable Object para serializar el primer acceso al paquete. */
export interface EstadoDeCarga {
  blockConcurrencyWhile<T>(cargar: () => Promise<T>): Promise<T>;
}

const BASE_HEX = 16;
const CIFRAS_POR_BYTE = 2;

function aHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(BASE_HEX).padStart(CIFRAS_POR_BYTE, '0')).join('');
}

async function leerBloque(
  leer: LeerActivo,
  ruta: string,
  bloque: BloqueDePaquete,
  senal?: AbortSignal,
): Promise<ArrayBuffer> {
  const solicitud = new Request(new URL(ruta, ORIGEN_DEL_BINDING), { signal: senal ?? null, redirect: 'manual' });
  const respuesta = await leer(solicitud);
  if (!respuesta.ok || respuesta.redirected) {
    throw new Error('No se pudo leer un bloque del paquete vigente');
  }
  const bytes = await respuesta.arrayBuffer();
  if (bytes.byteLength !== bloque.bytes || aHex(await crypto.subtle.digest('SHA-256', bytes)) !== bloque.sha256) {
    throw new Error('Bloque del paquete vigente con longitud o huella inválida');
  }
  return bytes;
}

function separarArchivos(bytes: ArrayBuffer, bloque: BloqueDePaquete, partes: Record<string, ArrayBuffer>): void {
  let desde = 0;
  for (const archivo of bloque.archivos) {
    const hasta = desde + archivo.bytes;
    if (hasta > bytes.byteLength || Object.hasOwn(partes, archivo.nombre)) {
      throw new Error('Despiece del paquete vigente inválido');
    }
    partes[archivo.nombre] = bytes.slice(desde, hasta);
    desde = hasta;
  }
  if (desde !== bytes.byteLength) {
    throw new Error('Sobran bytes en el bloque del paquete vigente');
  }
}

/** Da un único Datos por cargador. Una lectura abortada no contamina el estado guardado. */
export function crearCargadorDePaquete<D>(
  manifiesto: PaqueteDeActivos,
  rehidratar: (partes: Readonly<Record<string, ArrayBuffer>>) => D,
  estado?: EstadoDeCarga,
) {
  let datos: D | undefined;
  async function cargar(leer: LeerActivo, senal?: AbortSignal): Promise<D> {
    if (datos !== undefined) {
      return datos;
    }
    const partes: Record<string, ArrayBuffer> = Object.create(null);
    for (const bloque of manifiesto.bloques) {
      const ruta = `${RAIZ_PAQUETE_INTERNO}${manifiesto.huella}/${bloque.nombre}`;
      separarArchivos(await leerBloque(leer, ruta, bloque, senal), bloque, partes);
    }
    senal?.throwIfAborted();
    // No se comparte una promesa de E/S entre peticiones: Workerd ata la E/S al contexto de su petición.
    // Si dos lecturas coinciden, se conserva la primera instancia completa y se descarta la otra.
    datos ??= rehidratar(partes);
    return datos;
  }
  return {
    async obtener(leer: LeerActivo, senal?: AbortSignal): Promise<D> {
      if (datos !== undefined) {
        return datos;
      }
      if (!estado) {
        return cargar(leer, senal);
      }
      // Capturar el error dentro del cierre conserva el actor y permite repetir una avería transitoria.
      const resultado = await estado.blockConcurrencyWhile(async () => {
        try {
          return { ok: true as const, datos: await cargar(leer, senal) };
        } catch (error) {
          return { ok: false as const, error };
        }
      });
      if (!resultado.ok) {
        throw resultado.error;
      }
      return resultado.datos;
    },
  };
}
