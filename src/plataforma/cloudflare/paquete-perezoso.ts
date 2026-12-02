import { leerArchivoDelPaquete, soltarArchivoDelPaquete } from '../../comun/archivo-del-paquete.ts';
import { conTextosCompartidos } from '../../comun/textos-compartidos.ts';
import type { Datos } from '../../dominio/tipos-paquete.ts';
import { ARCHIVO_DE_CADA_PARTE, type ArchivoDelPaquete, PARTES, prepararParte } from '../archivos-del-paquete.ts';

/**
 * Lee una parte del paquete y la deja como queda en memoria: con una sola copia de cada texto corto que se repite
 * (conTextosCompartidos) y preparada como en el navegador (prepararParte).
 */
function leerParte<Parte extends keyof Datos>(parte: Parte, datos: Datos, importado: unknown): Datos[Parte] {
  const esco = parte === 'catalan' ? datos.esco : undefined;
  return prepararParte(parte, conTextosCompartidos(leerArchivoDelPaquete(importado)), esco);
}

/**
 * Los datos del paquete, con cada parte leída la primera vez que se pide; después se queda como una propiedad normal,
 * que no se puede reasignar. Su forma se afirma con `as Datos`: cada archivo es, byte a byte, el que exportó y validó la
 * cadena de datos con su manifiesto de huellas, y el Worker no lo vuelve a comprobar para no gastar su segundo de
 * arranque.
 *
 * Una parte leída se guarda primero en una sola asignación; después se suelta su texto y se fija la propiedad. Si el
 * aislado se corta antes de guardarla, la lectura siguiente la repite desde el texto conservado. Si se corta después,
 * la parte queda pendiente de cerrar, y la siguiente lectura de ella misma o de cualquier parte aún sin fijar suelta
 * su texto y fija su propiedad.
 *
 * @param modulos - Cada archivo del paquete, tal como lo entrega su import.
 */
export function datosQueSeLeenAlUsarlos(modulos: Readonly<Record<ArchivoDelPaquete, unknown>>): Datos {
  const datos = {};
  const sinCerrar = new Set<() => void>();
  for (const parte of PARTES) {
    const importado = modulos[ARCHIVO_DE_CADA_PARTE[parte]];
    let guardada: { readonly valor: Datos[typeof parte] } | undefined;
    const cerrar = (): void => {
      if (guardada === undefined) {
        return;
      }
      soltarArchivoDelPaquete(importado);
      Object.defineProperty(datos, parte, { value: guardada.valor, enumerable: true });
      sinCerrar.delete(cerrar);
    };
    Object.defineProperty(datos, parte, {
      enumerable: true,
      configurable: true,
      get() {
        sinCerrar.add(cerrar);
        for (const pendiente of sinCerrar) {
          pendiente();
        }
        guardada ??= { valor: leerParte(parte, datos as Datos, importado) };
        cerrar();
        return guardada.valor;
      },
    });
  }
  return datos as Datos;
}
