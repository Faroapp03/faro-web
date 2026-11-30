// «Datos globales · El mundo» (datos-globales-mundo.html), la tercera de las tres páginas del dossier: el globo con una
// luz en cada país con datos, el selector «Elige o busca tu país» y la ficha del país elegido (scripts/globo/). Con los
// datos ya comprobados (datos-globales/pagina.js) abre el globo en su sección; si el globo no se puede dibujar, la
// lista y la ficha siguen (globo/globo.js). Empieza importando sitio.js: no escribe nada antes de tener su diccionario.

import './sitio.js';
import './compatibilidad.js';
import { cargarLaPagina } from './datos-globales/pagina.js';
import { entradaDelIndice, pintarIndice } from './datos-globales/seccion.js';
import { porId } from './dom.js';
import { abrirGlobo } from './globo/globo.js';

const contenedor = porId('datos-globales-globo');
const preguntas = porId('datos-globales-preguntas');
const indice = porId('datos-globales-indice', HTMLOListElement);

/** El índice toma sus destinos de las tarjetas disponibles en la ficha que se acaba de dibujar. */
function preguntasDelTerritorio() {
  /** @type {HTMLLIElement[]} */
  const entradas = [];
  for (const titulo of contenedor.querySelectorAll('.globo-dato-titulo')) {
    if (!(titulo instanceof HTMLElement)) {
      continue;
    }
    const tema = titulo.dataset.texto?.replace(/^globo\.ficha\./u, '').replace(/\.titulo$/u, '');
    if (!tema) {
      continue;
    }
    titulo.id = `dg-mundo-${tema.replaceAll('.', '-')}`;
    titulo.tabIndex = -1;
    const numero = String(entradas.length).padStart(2, '0');
    titulo.dataset.numero = numero;
    entradas.push(entradaDelIndice(numero, `datos-globales.mundo.pregunta.${tema}`, titulo.id));
  }
  pintarIndice(indice, entradas);
  preguntas.hidden = entradas.length === 0;
}

// Sin await: la página ya está entera y el globo se abre al llegar los datos (datos-globales/pagina.js).
void cargarLaPagina(async (datos) => {
  contenedor.hidden = false;
  await abrirGlobo(contenedor, datos, { nivel: 2, alPintarFicha: preguntasDelTerritorio });
});
