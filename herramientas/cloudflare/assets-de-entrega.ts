/** Monta los bindings de un artefacto ya comprobado. El inventario web firmado queda intacto. */
import { constants, copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DescriptorArtefactoCloudflare } from './artefacto.ts';
import type { ServicioCloudflare } from './perfil-versiones.ts';

export function montarAssetsDeEntrega(
  origen: string,
  temporal: string,
  servicio: ServicioCloudflare,
  descriptor: DescriptorArtefactoCloudflare,
): string | undefined {
  if (descriptor.version === 1) {
    return servicio === 'principal' ? join(origen, 'web') : undefined;
  }
  const destino = join(temporal, 'assets');
  mkdirSync(destino, { mode: 0o700 });
  const carpeta = `runtime/${servicio}/`;
  for (const { ruta } of descriptor.archivos) {
    const web = servicio === 'principal' && ruta.startsWith('web/');
    const bloque = ruta.startsWith(`${carpeta}_faro-paquete-interno/`);
    if (!web && !bloque) {
      continue;
    }
    const relativo = web ? ruta.slice('web/'.length) : ruta.slice(carpeta.length);
    const archivo = join(destino, relativo);
    mkdirSync(dirname(archivo), { recursive: true, mode: 0o700 });
    copyFileSync(join(origen, ruta), archivo, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  }
  return destino;
}
