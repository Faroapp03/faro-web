/** Separa la cuota del portal de cualquier otro uso de la misma autoridad; no conserva la IP. */
import type { IdentificadoresLimite } from './acceso-publico/limite-continuo-sqlite.ts';
import { prepararIdentificadoresLimiteRecorrido } from './limite-recorrido.ts';

/** Aísla el propósito portal en todas las huellas del recorrido, también en las que solo se leen. */
export async function identificadoresLimitePortal(
  peticion: Request,
  secreto: string,
  ahora: number,
): Promise<IdentificadoresLimite> {
  const { identificadores: ids, firmar } = await prepararIdentificadoresLimiteRecorrido(peticion, secreto, ahora);
  const transformar = (base: string) => firmar(`faro/acceso-portal/v1:${base}`);
  return {
    clave: await transformar(ids.clave),
    recientes: await Promise.all(ids.recientes.map(transformar)),
    anteriores: await Promise.all(ids.anteriores.map(transformar)),
    ...(ids.prefijo
      ? {
          prefijo: {
            clave: await transformar(ids.prefijo.clave),
            recientes: await Promise.all(ids.prefijo.recientes.map(transformar)),
          },
        }
      : {}),
  };
}
