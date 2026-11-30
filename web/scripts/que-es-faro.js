// «Qué es Faro» (que-es-faro.html): lo que no hace scripts/etapas.js, que lleva sus siete partes con las pestañas de
// archivador y el panel de páginas de «Qué es la IA».
//
// Un enlace con una marca que ya no está en la página (las partes técnicas de antes: #resultados, #conectividad,
// #fuentes…) lleva a «Faro por dentro», con la misma marca.
//
// «Pruébalo», en «Borrar todo», hace lo mismo que el botón de «Tus datos» (scripts/borrar-datos.js, que se carga al
// pulsarlo): pide confirmación y borra lo que Faro guarda en este navegador; después, una raya verde barre la tarjeta y
// deja el aviso, sin salir de la página. Sin JavaScript, «Pruébalo» no aparece. No usa red.
//
// La (i) de «Tu informe laboral» explica que su icono lleva al informe de ejemplo: la burbuja sale al pasar el ratón
// (lo hace la hoja) y, al pulsarla o tocarla, se queda abierta hasta pulsar fuera, pulsarla otra vez o Esc.

import './sitio.js';
import { texto } from './textos.js';

/** Lo que dura el barrido de «Borrar todo», en ms: después, el foco pasa al aviso. */
const BARRIDO = 700;
/** La página con las partes técnicas que antes estaban aquí. */
const POR_DENTRO = 'faro-por-dentro.html';

/** Si la marca del enlace no está en la página, lleva a «Faro por dentro» con ella. */
function llevarLoTecnico() {
  const marca = decodeURIComponent(location.hash.slice(1));
  if (marca && !document.getElementById(marca)) {
    location.replace(`${POR_DENTRO}#${encodeURIComponent(marca)}`);
  }
}

/**
 * «Pruébalo»: pide confirmación, borra lo que Faro guarda en este navegador y barre la tarjeta hasta dejar el aviso.
 * «Volver» la deja como estaba (lo borrado sigue borrado).
 * @param {HTMLElement} tarjeta
 */
function prepararBorrado(tarjeta) {
  const antes = /** @type {HTMLElement} */ (tarjeta.querySelector('.dp-borrar-antes'));
  const despues = /** @type {HTMLElement} */ (tarjeta.querySelector('.dp-borrar-despues'));
  const probar = tarjeta.querySelector('[data-probar]');
  despues.inert = true;
  probar?.removeAttribute('hidden');
  probar?.addEventListener('click', async () => {
    if (!window.confirm(texto('informacion-y-creditos.borrar.confirmar'))) {
      return;
    }
    const { borrarLoDeFaro } = await import('./borrar-datos.js');
    if (!(await borrarLoDeFaro())) {
      window.alert(texto('informacion-y-creditos.borrar.error'));
      return;
    }
    tarjeta.classList.add('dp-borrada');
    antes.inert = true;
    despues.inert = false;
    setTimeout(() => despues.querySelector('button')?.focus({ preventScroll: true }), BARRIDO);
  });
  tarjeta.querySelector('[data-volver]')?.addEventListener('click', () => {
    tarjeta.classList.remove('dp-borrada');
    antes.inert = false;
    despues.inert = true;
    antes.querySelector('button')?.focus({ preventScroll: true });
  });
}

llevarLoTecnico();
window.addEventListener('hashchange', llevarLoTecnico);
for (const tarjeta of document.querySelectorAll('[data-borrar]')) {
  prepararBorrado(/** @type {HTMLElement} */ (tarjeta));
}

/** La (i) que se abre y se cierra al pulsarla; fuera de ella o con Esc, se cierra. @param {HTMLElement} boton */
function prepararInfo(boton) {
  const abrir = (/** @type {boolean} */ abierta) => boton.setAttribute('aria-expanded', String(abierta));
  boton.addEventListener('click', () => abrir(boton.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('click', (evento) => {
    if (evento.target instanceof Node && !boton.contains(evento.target)) {
      abrir(false);
    }
  });
  document.addEventListener('keydown', (evento) => {
    if (evento.key === 'Escape') {
      abrir(false);
    }
  });
}

for (const boton of document.querySelectorAll('[data-info]')) {
  prepararInfo(/** @type {HTMLElement} */ (boton));
}
