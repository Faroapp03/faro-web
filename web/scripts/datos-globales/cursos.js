// El dossier solo recibe recuentos de la edición del catálogo que construye la web.
import { crear } from '../dom.js';
import { traducible } from '../textos.js';
import { numeroDelCapitulo } from './capitulos.js';
import { filaDeComparacion } from './clasificacion.js';
import { conTexto } from './ficha.js';
import { seccion } from './seccion.js';

/** @typedef {{total:number, fecha:string, proveedores:[string, number][], modalidades:[string, number][],
 * horas:[string, number][], temas:[string, number][]}} ResumenCursos */

/** @returns {ResumenCursos | null} */
export function leerResumenCursos() {
  const plantilla = /** @type {HTMLTemplateElement | null} */ (document.querySelector('template[data-resumen-cursos]'));
  const texto = plantilla?.content?.textContent?.trim();
  return texto ? JSON.parse(texto) : null;
}

/** @param {keyof Pick<ResumenCursos, 'proveedores' | 'modalidades' | 'horas' | 'temas'>} grupo @param {string} clave */
function etiqueta(grupo, clave) {
  if (grupo === 'proveedores') {
    return clave;
  }
  if (clave === 'sin-dato') {
    return traducible('datos-globales.cursos.sin-dato');
  }
  if (grupo === 'horas') {
    return traducible(`datos-globales.cursos.horas.${clave}`);
  }
  return traducible(`catalogo.${grupo === 'temas' ? 'tema' : 'modalidad'}.${clave}`);
}

/** @param {ResumenCursos} cursos */
function figurasDeCursos(cursos) {
  return /** @type {const} */ (['proveedores', 'modalidades', 'horas', 'temas']).map((grupo) => {
    const filas = cursos[grupo].map(([clave, n]) =>
      filaDeComparacion(etiqueta(grupo, clave), n, String, cursos.total || 1),
    );
    return crear(
      'figure',
      { className: 'dg-figura dg-desglose' },
      conTexto('h3', { className: 'dg-figura-titulo' }, traducible(`datos-globales.cursos.${grupo}.titulo`)),
      crear('ul', { className: 'dg-comparacion-barras' }, ...filas),
      conTexto('figcaption', { className: 'dg-figura-pie' }, traducible(`datos-globales.cursos.${grupo}.pie`)),
    );
  });
}

/** @param {ResumenCursos | null} cursos */
export function capituloCursos(cursos) {
  const enlace = conTexto(
    'a',
    { href: 'cursos.html', className: 'dg-ver-catalogo' },
    traducible('datos-globales.cursos.abrir'),
  );
  const contenido = cursos
    ? [
        conTexto(
          'p',
          { className: 'dg-entradilla' },
          traducible('datos-globales.cursos.edicion', {
            total: cursos.total,
            fecha: cursos.fecha.split('-').reverse().join('/'),
          }),
        ),
        enlace,
        crear('div', { className: 'dg-cursos-figuras' }, ...figurasDeCursos(cursos)),
      ]
    : [conTexto('p', { className: 'dg-entradilla' }, traducible('datos-globales.cursos.sin-edicion')), enlace];
  return seccion(
    {
      id: 'cursos',
      numero: numeroDelCapitulo('cursos'),
      tema: traducible('datos-globales.cursos.tema'),
      pregunta: traducible('datos-globales.cursos.pregunta'),
      titular: traducible('datos-globales.cursos.titulo'),
    },
    contenido,
  );
}
