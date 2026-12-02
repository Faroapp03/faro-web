/**
 * Lo que distingue un rechazo de Faro del de un cortafuegos o un proxy: el service worker solo toma por privada una
 * instalación con un 401 o un 403 que lo lleve (src/service-worker/modo.js, evidenciaDe).
 */
export const DEL_PORTAL_PRIVADO = { 'x-faro-portal': 'privado' } as const;

/**
 * Un 429 por saturación lo marca esta cabecera: la red no ha agotado sus intentos, llegan demasiadas peticiones a la
 * vez. Sin ella, el 429 es el de la propia red. Los guiones de las dos pantallas eligen así el aviso.
 */
export const CABECERA_LIMITE = 'x-faro-limite';
export const LIMITE_SATURADO = 'saturado';
