/**
 * Web Crypto con ML-DSA-65: con ella firma el principal las respuestas MCP (src/api/mcp/firma-de-respuesta.ts). Sin
 * esta bandera workerd no trae el algoritmo y, con claves de firma, la API del principal no arranca.
 */
export const BANDERA_DE_FIRMA_MCP = 'webcrypto_modern_algorithms';
/** Las banderas del Worker de Cursos: no firma nada, y solo lleva la ruta pública de sus peticiones. */
export const BANDERAS_DE_CURSOS: readonly string[] = ['global_fetch_strictly_public'];
/** Las banderas del Worker principal: las de Cursos y la de la firma MCP. */
export const BANDERAS_DEL_PRINCIPAL: readonly string[] = [...BANDERAS_DE_CURSOS, BANDERA_DE_FIRMA_MCP];

/** Las peticiones a proveedores atraviesan la ruta pública de Cloudflare, también dentro de la propia zona. */
export function usaFetchPublico(flags: unknown): flags is string[] {
  return (
    Array.isArray(flags) &&
    flags.every((flag) => typeof flag === 'string' && /^[a-z][a-z0-9_]*$/.test(flag)) &&
    new Set(flags).size === flags.length &&
    flags.includes('global_fetch_strictly_public') &&
    !flags.includes('global_fetch_private_origin')
  );
}

/** Las banderas de un principal: ruta pública y los algoritmos con que firma las respuestas MCP. */
export function banderasDelPrincipal(flags: unknown): flags is string[] {
  return usaFetchPublico(flags) && flags.includes(BANDERA_DE_FIRMA_MCP);
}

/** Las banderas de un Worker de Cursos: ruta pública y, como no firma, sin la bandera propia del principal. */
export function banderasDeCursos(flags: unknown): flags is string[] {
  return usaFetchPublico(flags) && !flags.includes(BANDERA_DE_FIRMA_MCP);
}

/** Las banderas que el de Cursos comparte con su principal: todas menos la de la firma MCP, en el mismo orden. */
export function banderasCompartidasConCursos(delPrincipal: readonly string[]): string[] {
  return delPrincipal.filter((flag) => flag !== BANDERA_DE_FIRMA_MCP);
}
