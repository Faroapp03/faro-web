// Lo que necesita, para firmar, una prueba que lanza una construcción con el entorno cerrado: la cadena de prueba que
// ya traiga el entorno de la batería (scripts/verificar.ts la pone cuando las fuentes llevan raíz de firmas) o, si la
// prueba corre suelta, una nueva. Sin raíz en las fuentes no hace falta nada. Nunca es la clave diaria real.
import { VARIABLE_DE_LA_CLAVE_DIARIA } from '../../herramientas/firmas/firmar-manifiesto.ts';
import {
  entornoParaConstruirSinPublicar,
  VARIABLE_DE_LA_RAIZ_DE_PRUEBA,
} from '../../herramientas/firmas/raiz-de-prueba.ts';

/** Las variables de firma que hay que pasar a una construcción lanzada con un entorno cerrado. */
export function entornoDeFirmasDePrueba(): Record<string, string> {
  const heredadas = Object.fromEntries(
    [VARIABLE_DE_LA_RAIZ_DE_PRUEBA, VARIABLE_DE_LA_CLAVE_DIARIA].flatMap((nombre) => {
      const valor = process.env[nombre];
      return valor ? [[nombre, valor]] : [];
    }),
  );
  return { ...heredadas, ...entornoParaConstruirSinPublicar(heredadas) };
}
