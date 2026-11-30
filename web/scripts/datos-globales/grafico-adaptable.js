import { crear } from '../dom.js';
import { alCambiarIdioma } from '../idioma.js';

/** El ancho con que se dibuja un gráfico que todavía no está en la página (o en un DOM sin disposición). */
export const ANCHO_SIN_MEDIDA = 640;

/**
 * Un gráfico que se dibuja a su ancho real. Se vuelve a dibujar, sin animación, cuando cambia ese ancho (los avisos
 * del ResizeObserver se agrupan en un solo cuadro) o el idioma (sus rótulos son texto del SVG). Sin medida (todavía
 * fuera de la página, o en un DOM sin disposición), se dibuja a ANCHO_SIN_MEDIDA.
 * Con `signal`, deja de redibujarse (de ancho y de idioma) cuando se aborta: lo usa quien sustituye sus gráficos (la
 * ficha de «El mundo», al elegir otro país).
 * @param {(ancho: number) => SVGElement} dibujar @param {{ signal?: AbortSignal }} [opciones]
 * @returns {{ nodo: HTMLElement, redibujar: () => void }}
 */
export function grafico(dibujar, { signal } = {}) {
  const nodo = crear('div', { className: 'dg-g' });
  let ultimo = 0;
  let pendiente = false;
  const pintar = (/** @type {boolean} */ siempre) => {
    const medido = Math.floor(nodo.clientWidth || 0);
    const ancho = medido > 0 ? medido : ANCHO_SIN_MEDIDA;
    if (siempre || ancho !== ultimo) {
      ultimo = ancho;
      nodo.replaceChildren(dibujar(ancho));
    }
  };
  pintar(true);
  if (typeof ResizeObserver === 'function') {
    const observador = new ResizeObserver(() => {
      if (!pendiente) {
        pendiente = true;
        requestAnimationFrame(() => {
          pendiente = false;
          pintar(false);
        });
      }
    });
    observador.observe(nodo);
    signal?.addEventListener('abort', () => observador.disconnect(), { once: true });
  }
  alCambiarIdioma(() => pintar(true), signal ? { signal } : {});
  return { nodo, redibujar: () => pintar(true) };
}
