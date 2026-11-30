/**
 * El contexto censal del informe de ejemplo: en pantalla, con JavaScript, sigue en el informe con su contenido pero
 * oculto, y se lee en la pestaña «Origen de los datos», que abre su botón; en el papel no sale, ni con el guion ni sin
 * él, y el PDF sigue en dos páginas.
 */
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { ESTADO_HTTP } from '../../src/comun/estados-http.ts';
import { estabilizar } from './observacion.ts';

/** El texto de un elemento tal como está en el documento, con los espacios reducidos a uno. */
const sinEspaciosDeMas = (texto: string | null) => (texto ?? '').replace(/\s+/gu, ' ').trim();

/**
 * Abre «Origen de los datos» desde el informe de ejemplo y devuelve el texto del contexto censal tal como se ve en la
 * hoja de origen, después de comprobar que está a la vista y que es el mismo del informe.
 */
async function censalEnElOrigen(ejemplo: Page, texto: string): Promise<string> {
  const boton = ejemplo.locator('main .ib-cierre [data-origen-datos]');
  assert(await boton.isVisible(), 'El botón «Origen de los datos» está a la vista');
  const [origen] = await Promise.all([ejemplo.waitForEvent('popup'), boton.click()]);
  try {
    await origen.waitForLoadState('load');
    assert.equal(new URL(origen.url()).pathname.split('/').at(-1), 'origen-datos.html');
    const copia = origen.locator('[data-origen-documento] .origen-datos-hoja .ib-contexto-censal');
    await copia.waitFor({ state: 'visible' });
    await estabilizar(origen);
    assert(await copia.isVisible(), 'El contexto censal se ve en la hoja de origen');
    assert.equal(sinEspaciosDeMas(await copia.textContent()), texto, 'con el mismo contenido que el informe');
    const visto = await copia.innerText();
    assert(visto.trim().length > 0, 'y con su texto pintado');
    return visto;
  } finally {
    await origen.close();
  }
}

export async function apartadoCensalDelEjemplo(
  pagina: Page,
  origen: string,
  idioma: 'es' | 'ca',
  contarPaginas: (ejemplo: Page) => Promise<number | null>,
) {
  const ejemplo = await pagina.context().newPage();
  try {
    assert.equal((await ejemplo.goto(`${origen}/informe-ejemplo.html`))?.status(), ESTADO_HTTP.correcto);
    await ejemplo.waitForFunction(
      (elegido) =>
        document.querySelector('main')?.lang === elegido &&
        document.querySelector<HTMLElement>('main [data-ancho]')?.style.getPropertyValue('--ancho') !== '',
      idioma,
    );
    await ejemplo.emulateMedia({ media: 'screen' });
    const apartado = ejemplo.locator('main > .ib-contexto-censal');
    await estabilizar(ejemplo);
    assert.equal(await apartado.getAttribute('hidden'), '', 'En pantalla, el informe deja oculto el contexto censal');
    assert.equal(await apartado.isVisible(), false, 'El contexto censal no se ve en el informe');
    const texto = sinEspaciosDeMas(await apartado.textContent());
    assert(texto.length > 0, 'El contexto censal conserva su contenido');
    const enElOrigen = await censalEnElOrigen(ejemplo, texto);
    await ejemplo.emulateMedia({ media: 'print' });
    await estabilizar(ejemplo);
    assert.equal(await apartado.isVisible(), false, 'El contexto censal no sale en el papel');
    // Sin el guion el apartado no lleva hidden: la plantilla también lo deja fuera del papel.
    await apartado.evaluate((nodo) => nodo.removeAttribute('hidden'));
    await estabilizar(ejemplo);
    assert.equal(await apartado.isVisible(), false, 'La plantilla excluye el contexto censal del papel');
    await apartado.evaluate((nodo) => nodo.setAttribute('hidden', ''));
    await estabilizar(ejemplo);
    const paginas = await contarPaginas(ejemplo);
    if (paginas !== null) {
      assert.equal(paginas, 2, 'El PDF de ejemplo ocupa dos páginas');
    }
    return { texto, enElOrigen, ocultoEnPapel: true, paginas };
  } finally {
    await ejemplo.close();
  }
}
