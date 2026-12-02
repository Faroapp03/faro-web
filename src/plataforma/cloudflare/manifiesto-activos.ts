/** La construcción Cloudflare sustituye esta plantilla por el manifiesto del paquete exacto. */
import type { Datos } from '../../dominio/tipos-paquete.ts';
import { PAQUETE } from './paquete.ts';
import type { PaqueteDeActivos } from './paquete-en-activos.ts';

export const PRINCIPAL: PaqueteDeActivos = { huella: '', bloques: [] };
export const CURSOS: PaqueteDeActivos = PRINCIPAL;

/** Las pruebas que importan la entrada TypeScript leen los mismos JSON que antes. */
export const PAQUETE_DE_FUENTES: Datos | undefined = PAQUETE;
