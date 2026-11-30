// Las páginas de «Datos globales» con el DOM de prueba, en castellano y en catalán: lo que pintan la de Cataluña
// (scripts/datos-globales.js) y la de la Unión Europea (scripts/datos-globales-ue.js), ocho diapositivas cada una. Las
// cifras de la IA llegan del archivo de datos (la muestra fija del dossier o el archivo publicado) y las del trabajo,
// del resumen que la construcción deja en cada página: aquí lo dan los mismos generadores
// (herramientas/web/resumen-trabajo-region.ts y resumen-trabajo-ue.ts) con el paquete de datos. También comprueba que,
// si los datos no llegan, no se enseña ninguna cifra. La lectura del archivo se prueba en
// pruebas/conectividad/datos-globales-lector.test.ts, y las cifras y los titulares, en
// pruebas/web-datos-globales-comunes/cifras.test.ts y pruebas/web-datos-globales-comunes/comparabilidad.test.ts.
// Se ejecutan con node --test pruebas/web-datos-globales-capitulos/*.test.js.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import { resumirTrabajo } from '../../herramientas/web/resumen-trabajo-region.ts';
import { resumirTrabajoUe } from '../../herramientas/web/resumen-trabajo-ue.ts';
import { RUTAS } from '../../src/plataforma/node/rutas.ts';
import ca from '../../web/idiomas/ca.js';
import es from '../../web/idiomas/es.js';
import {
  CAPITULOS,
  CAPITULOS_DEL_TRABAJO,
  INDICADORES,
  numeroDelCapitulo,
} from '../../web/scripts/datos-globales/capitulos.js';
import { numeroEscrito, porcentajeEscrito } from '../../web/scripts/datos-globales/cifras.js';
import { leerDatosGlobales } from '../../web/scripts/datos-globales/datos.js';
import {
  almacenEnMemoria,
  CLASES_DE_NODO,
  definido,
  ElementoDePrueba,
  esperar,
  navegadorDePrueba,
  elemento as nodoDelDom,
  paginaDePrueba,
  sinRedDeVerdad,
} from './dom.ts';

sinRedDeVerdad();

const WEB = new URL('../../web/', import.meta.url);
const TEXTO_DE_LA_MUESTRA = readFileSync(new URL('../fixtures/datos-globales-muestra.json', import.meta.url), 'utf8');
/** Datos fijos del dossier: recorte de web/datos/datos-globales.json con los seis territorios de la comparación. */
const DOSSIER = readFileSync(new URL('../fixtures/datos-globales-dossier.json', import.meta.url), 'utf8');
/** Los datos publicados (web/datos/datos-globales.json): las cifras reales que enseña la página. */
const PUBLICADOS = readFileSync(new URL('../../web/datos/datos-globales.json', import.meta.url), 'utf8');
/** El resumen del trabajo que la construcción deja en cada página, sacado del paquete de datos por sus generadores. */
const RESUMEN_DE_CATALUNA = resumirTrabajo(RUTAS.paquete);
const RESUMENES = Object.freeze({
  'template[data-resumen-trabajo]': JSON.stringify(RESUMEN_DE_CATALUNA),
  'template[data-resumen-ue]': JSON.stringify(resumirTrabajoUe(RUTAS.paquete)),
});
/**
 * Lo que pintan las páginas con los datos del dossier fijo: los capítulos, los del trabajo (la mitad izquierda del
 * índice), las filas de cada comparación de territorios (los cinco y la media de la UE) y las del cuadro de mujeres y
 * hombres.
 */
const CON_EL_DOSSIER = Object.freeze({
  capitulos: 8,
  capitulosDelTrabajo: 4,
  territoriosConLaUe: 6,
  filasDeLaBrecha: 4,
});
/** Las preguntas del dossier de Cataluña, en su orden; la UE cambia solo la primera. */
const PREGUNTAS = Object.freeze([
  '¿Cuánta gente trabaja en Cataluña, y en qué?',
  '¿Cómo se contrata?',
  '¿Cuánto se cobra?',
  '¿Mejora el empleo?',
  '¿Cuántas empresas usan IA?',
  '¿Quién usa la IA para trabajar?',
  '¿Qué trabajos están más expuestos a la IA?',
  '¿Existe brecha de género?',
]);
/** Una cifra de la UE por debajo de la de Cataluña (24,04) por menos de un punto: no la deja «por encima». */
const UE_CASI_IGUAL = 23.5;
/** Una cifra del trabajo manual por debajo de la del no manual (44,2) por menos de un punto: no es «sobre todo». */
const MANUAL_CASI_IGUAL = 43.5;
/** Una cifra de 2023 que no llega a la mitad de la de 2025 (24,04): ya no es «más del doble». */
const EMPRESAS_EN_2023_SIN_DOBLAR = 12.5;
/** Lo más que se aleja una cifra escrita con un decimal de la que dibuja su barra. */
const REDONDEO_DE_UN_DECIMAL = 0.051;
/** El primer año comparable de las empresas y el último del dossier fijo. */
const PRIMER_ANIO = 2023;
const ULTIMO_ANIO = 2025;
const UN_MILLON = 1_000_000;
/** La muestra como llega del JSON, para cambiarle un campo en cada prueba. @returns {import('./fixture-tipos.js').Crudos} */
function muestra() {
  return JSON.parse(TEXTO_DE_LA_MUESTRA);
}

// ---------- La página ----------

/** scripts/datos-globales.js, que se ejecuta tal cual salvo sitio.js: el idioma lo inicia la prueba. */
const PAGINA = new URL('../../web/scripts/datos-globales.js', import.meta.url);
/** scripts/datos-globales-ue.js, la página «Unión Europea», igual. */
const PAGINA_UE = new URL('../../web/scripts/datos-globales-ue.js', import.meta.url);
/** El HTML de cada página: de él salen los elementos con id que encuentra su script. */
const HTML_DE = new Map([
  [PAGINA.href, 'datos-globales.html'],
  [PAGINA_UE.href, 'datos-globales-ue.html'],
]);
const hook = registerHooks({
  resolve(especificador, contexto, siguiente) {
    const desdeLaPagina = [PAGINA, PAGINA_UE].some((pagina) => contexto.parentURL?.startsWith(`${pagina.href}?`));
    if (!desdeLaPagina || especificador !== './sitio.js') {
      return siguiente(especificador, contexto);
    }
    return { url: 'data:text/javascript,', shortCircuit: true };
  },
});
after(() => hook.deregister());
/** Lo que se espera a que la página pinte, y cada cuánto se mira. */
const ESPERA_DE_LA_PAGINA_MS = 5_000;
const PAUSA_MS = 5;

/**
 * El DOM de prueba de una página, con los mismos elementos con id que su HTML y lo que el DOM de prueba no trae: el
 * resumen del trabajo en su plantilla (como lo deja la construcción) y las escuchas del documento.
 * @param {URL} pagina @returns {ReturnType<typeof paginaDePrueba>}
 */
function domDeLaPagina(pagina) {
  const html = readFileSync(new URL(definido(HTML_DE.get(pagina.href)), WEB), 'utf8');
  const ids = [...new Set([...html.matchAll(/\bid="(datos-globales-[\w-]+)"/g)].map(([, id]) => definido(id)))];
  const dom = paginaDePrueba({ ids });
  const escuchas = new EventTarget();
  Object.assign(dom.documento, {
    querySelector: (/** @type {string} */ selector) => {
      const resumen = RESUMENES[/** @type {keyof typeof RESUMENES} */ (selector)];
      return resumen === undefined ? null : { content: { textContent: resumen } };
    },
    addEventListener: escuchas.addEventListener.bind(escuchas),
    removeEventListener: escuchas.removeEventListener.bind(escuchas),
  });
  return dom;
}

/**
 * Espera a que la página deje de decir que carga, como mucho ESPERA_DE_LA_PAGINA_MS.
 * @param {ElementoDePrueba | undefined} estado el elemento de estado de la página
 */
async function esperarAQuePinte(estado) {
  for (let esperado = 0; esperado < ESPERA_DE_LA_PAGINA_MS; esperado += PAUSA_MS) {
    if (estado?.textContent !== 'Cargando los datos…') {
      return;
    }
    await esperar(PAUSA_MS);
  }
}

/**
 * Abre la página con el DOM de prueba y una red que sirve `respuesta` en datos/datos-globales.json. Cada apertura
 * importa la página otra vez (con su propia consulta en la dirección); `pagina` es la de Cataluña o la de la UE, y
 * `hash`, el fragmento de la dirección.
 * @param {import('node:test').TestContext} contexto @param {() => Response} respuesta @param {string} vez
 * @param {{ pagina?: URL, hash?: string }} [opciones]
 * @returns {Promise<((id: string) => ElementoDePrueba) & { tiene: (id: string) => boolean }>} el elemento de la página
 *   con el id `datos-globales-<id>`, y si la página lo tiene
 */
async function abrirLaPagina(contexto, respuesta, vez, { pagina = PAGINA, hash = '' } = {}) {
  const { documento, porId } = domDeLaPagina(pagina);
  navegadorDePrueba(contexto, {
    ...CLASES_DE_NODO,
    document: documento,
    localStorage: almacenEnMemoria(),
    location: { href: `https://faroapp.org/${HTML_DE.get(pagina.href)}${hash}`, hash },
    fetch: async (/** @type {URL} */ direccion) =>
      direccion.pathname === '/datos/datos-globales.json' ? respuesta() : new Response('', { status: 404 }),
  });
  const { iniciarIdioma } = await import('../../web/scripts/idioma.js');
  await iniciarIdioma();
  await import(`${pagina.href}?${vez}`);
  await esperarAQuePinte(porId.get('datos-globales-estado'));
  return Object.assign((/** @type {string} */ id) => nodoDelDom(porId.get(`datos-globales-${id}`)), {
    tiene: (/** @type {string} */ id) => porId.has(`datos-globales-${id}`),
  });
}

/** Los capítulos que ha pintado la página. @param {(id: string) => ElementoDePrueba} elemento */
function capitulosDe(elemento) {
  return elemento('capitulos').querySelectorAll('section.dg-capitulo');
}

/** El texto de cada elemento que cumple `selector` dentro de `raiz`. @param {ElementoDePrueba | undefined} raiz @param {string} selector */
function textos(raiz, selector) {
  return nodoDelDom(raiz)
    .querySelectorAll(selector)
    .map((nodo) => nodo.textContent);
}

/** Un capítulo por su id («empresas» → section#dg-empresas). @param {(id: string) => ElementoDePrueba} elemento @param {string} id */
function capituloDe(elemento, id) {
  return nodoDelDom(capitulosDe(elemento).find((capitulo) => capitulo.id === `dg-${id}`));
}

/** El texto de una pieza de la tarjeta que responde un capítulo. @param {ElementoDePrueba} capitulo @param {string} clase */
function deLaRespuesta(capitulo, clase) {
  return nodoDelDom(capitulo.querySelector('article.dg-respuesta')).querySelector(`p.${clase}`)?.textContent ?? '';
}

/**
 * Las filas de una comparación de territorios, en su orden: el código, el nombre, la cifra escrita y el ancho de la
 * barra. @param {ElementoDePrueba} lista la lista de barras
 */
function filasDeComparacion(lista) {
  return lista.querySelectorAll('li.dg-comparacion-fila').map((fila) => ({
    codigo: fila.getAttribute('data-territorio'),
    nombre: fila.children[0]?.textContent,
    cifra: fila.querySelector('strong')?.textContent ?? null,
    ancho: fila.querySelector('span.ib-barra-tramo')?.style.getPropertyValue('--ancho') ?? null,
  }));
}

/** El número de una cifra escrita («24,0 %» → 24). @param {string | null} cifra */
function leida(cifra) {
  return Number.parseFloat((cifra ?? '').replace(',', '.'));
}

/** El dossier fijo con un cambio. @param {(datos: import('./fixture-tipos.js').Crudos) => void} cambiar */
function dossierCon(cambiar) {
  /** @type {import('./fixture-tipos.js').Crudos} */
  const datos = JSON.parse(DOSSIER);
  cambiar(datos);
  return JSON.stringify(datos);
}

/**
 * Cambia en los datos la cifra de un indicador en un territorio y un año.
 * @param {import('./fixture-tipos.js').Crudos} datos
 * @param {{ codigo: string, indicador: string, anio: number, valor: number }} cifra
 */
function cambiarCifra(datos, { codigo, indicador, anio, valor }) {
  const territorio = definido(datos.territorios.find((candidato) => candidato.codigo === codigo));
  definido(territorio.valores.find((cifra) => cifra.indicador === indicador && cifra.anio === anio)).valor = valor;
}

/**
 * El titular de cada capítulo recibe el foco y el capítulo acaba con «Volver a las preguntas».
 * @param {ReturnType<typeof capitulosDe>} capitulos
 */
function comprobarFocoYVuelta(capitulos) {
  for (const capitulo of capitulos) {
    const titulo = nodoDelDom(capitulo.querySelector('h2'));
    assert.equal(titulo.getAttribute('tabindex'), '-1', `${capitulo.id}: el titular recibe el foco`);
    assert.equal(capitulo.getAttribute('aria-labelledby'), titulo.id, `${capitulo.id}: la sección se nombra por él`);
    const volver = nodoDelDom(capitulo.querySelector('p.dg-volver a'));
    assert.equal(volver.getAttribute('href'), '#dg-indice-titulo');
    assert.equal(volver.textContent, 'Volver a las preguntas');
  }
}

/** Método, Fuentes y la página de la UE no son capítulos: ni número propio ni sitio en el índice. */
function comprobarQueNoSonCapitulos() {
  assert.throws(() => numeroDelCapitulo('metodo'), RangeError);
  assert.throws(() => numeroDelCapitulo('fuentes'), RangeError);
  assert.doesNotMatch(
    readFileSync(new URL('datos-globales.html', WEB), 'utf8'),
    /dg-desplegable-numero|dg-capitulo-numero">(09|10)</u,
  );
  assert.throws(() => numeroDelCapitulo('ue'), RangeError);
}

test('el dossier: ocho capítulos numerados, cada uno con su pregunta, su respuesta y «Volver a las preguntas»', async (contexto) => {
  const elemento = await abrirLaPagina(contexto, () => new Response(DOSSIER), 'dossier');
  assert.equal(elemento('estado').textContent, '');
  const capitulos = capitulosDe(elemento);
  assert.deepEqual(
    capitulos.map((capitulo) => capitulo.id),
    CAPITULOS.map((id) => `dg-${id}`),
  );
  assert.deepEqual(
    capitulos.map((capitulo) => capitulo.querySelector('h2 span.dg-capitulo-numero')?.textContent),
    ['01', '02', '03', '04', '05', '06', '07', '08'],
  );
  assert.deepEqual(textos(elemento('capitulos'), 'p.dg-pregunta'), PREGUNTAS);
  assert.equal(textos(elemento('capitulos'), 'p.dg-respuesta-titular').length, CON_EL_DOSSIER.capitulos);
  const { empleo } = RESUMEN_DE_CATALUNA;
  const millones = numeroEscrito(empleo.personas / UN_MILLON, 2);
  const variacion = porcentajeEscrito(Math.abs(empleo.variacion));
  assert.equal(
    deLaRespuesta(capituloDe(elemento, 'empleo'), 'dg-respuesta-titular'),
    `${millones} millones de personas, un ${variacion} ${empleo.variacion < 0 ? 'menos' : 'más'} que hace un año.`,
    'la respuesta del trabajo sale del resumen que deja la construcción',
  );
  assert.equal(
    deLaRespuesta(capituloDe(elemento, 'empresas'), 'dg-respuesta-titular'),
    '24 de cada 100, más del doble que en 2023.',
  );
  assert.equal(
    deLaRespuesta(capituloDe(elemento, 'uso'), 'dg-respuesta-titular'),
    '24 de cada 100 personas, sobre todo en trabajos de oficina y profesionales.',
  );
  comprobarFocoYVuelta(capitulos);
  assert.equal(elemento('preguntas').hidden, false);
  assert.equal(elemento('capitulos').hidden, false);
  comprobarQueNoSonCapitulos();
});

test('los datos publicados pintan los capítulos en las dos páginas y la fecha de consulta en la de la UE', async (contexto) => {
  const aviso = contexto.mock.method(console, 'warn', () => {});
  const [anio, mes, dia] = JSON.parse(PUBLICADOS).generado.split('-');
  for (const { pagina, vez } of [
    { pagina: PAGINA, vez: 'publicados-paises' },
    { pagina: PAGINA_UE, vez: 'publicados-ue' },
  ]) {
    const elemento = await abrirLaPagina(contexto, () => new Response(PUBLICADOS), vez, { pagina });
    assert.equal(elemento('estado').textContent, '');
    const capitulos = capitulosDe(elemento);
    assert.equal(capitulos.length, CON_EL_DOSSIER.capitulos);
    assert.ok(capitulos.every((capitulo) => capitulo.id.startsWith('dg-') && capitulo.querySelector('h2')));
    for (const capitulo of capitulos) {
      assert.doesNotMatch(capitulo.textContent, /undefined|NaN|\{[a-z]+\}/u, capitulo.id);
    }
    if (pagina === PAGINA_UE) {
      assert.equal(elemento('consultadas').textContent, `Fecha de consulta: ${dia}/${mes}/${anio}.`);
    } else {
      assert.equal(elemento.tiene('consultadas'), false, 'Cataluña no tiene sección de fuentes');
    }
  }
  assert.equal(aviso.mock.calls.length, 0);
});

test('el índice: una pregunta sencilla por capítulo, sin cifras, que enlaza con su titular; el trabajo, a la izquierda', async (contexto) => {
  const elemento = await abrirLaPagina(contexto, () => new Response(DOSSIER), 'indice');
  const entradas = elemento('indice').querySelectorAll('li a');
  assert.equal(entradas.length, CON_EL_DOSSIER.capitulos);
  for (const [i, entrada] of entradas.entries()) {
    const capitulo = nodoDelDom(capitulosDe(elemento)[i]);
    assert.equal(entrada.getAttribute('href'), `#${capitulo.querySelector('h2')?.id}`);
    assert.equal(entrada.getAttribute('data-dg-salto'), '');
    assert.equal(
      entrada.querySelector('span.dg-indice-numero')?.textContent,
      capitulo.querySelector('span.dg-capitulo-numero')?.textContent,
    );
    assert.equal(
      entrada.querySelector('span.dg-indice-pregunta')?.textContent,
      capitulo.querySelector('p.dg-pregunta')?.textContent,
    );
    assert.doesNotMatch(entrada.querySelector('span.dg-indice-pregunta')?.textContent ?? '', /\d/u, 'sin cifras');
  }
  const mitades = elemento('indice').children;
  assert.ok(mitades.every((mitad) => mitad.classList.contains('dg-indice-mitad')));
  assert.deepEqual(
    mitades.map((mitad) => mitad.querySelectorAll('a').map((enlace) => enlace.getAttribute('href'))),
    [
      CAPITULOS_DEL_TRABAJO.map((id) => `#dg-${id}-titulo`),
      CAPITULOS.filter((id) => !CAPITULOS_DEL_TRABAJO.includes(id)).map((id) => `#dg-${id}-titulo`),
    ],
  );
  assert.equal(mitades[0]?.querySelectorAll('a').length, CON_EL_DOSSIER.capitulosDelTrabajo);
});

test('la portada es mínima: título, entradilla y estado; sin «Edición» ni «Cómo leer las cifras»', () => {
  for (const archivo of ['datos-globales.html', 'datos-globales-ue.html']) {
    const html = readFileSync(new URL(archivo, WEB), 'utf8');
    assert.doesNotMatch(html, /dg-portada-datos|datos-globales-edicion|dg-leer|datos-globales-leer/, archivo);
    assert.match(html, /<header class="dg-portada dg-portada--sola">/, archivo);
    assert.match(html, /<p class="entradilla" data-texto="datos-globales\.(ue\.)?entradilla"/, archivo);
    assert.match(html, /<p class="dg-estado" id="datos-globales-estado" role="status"><\/p>/, archivo);
    assert.match(html, /id="dg-indice-titulo" tabindex="-1"/, archivo);
  }
});

/**
 * Lo que dice con palabras la diapositiva de un capítulo: su respuesta y su explicación, el título de su gráfico y la
 * fuente al pie (salvo la brecha, que la da fila a fila), y, en cada tarjeta que lo demuestra, qué demuestra, qué
 * mide y su fuente. @param {ElementoDePrueba} capitulo
 */
function comprobarFrasesDelCapitulo(capitulo) {
  for (const clase of ['dg-respuesta-titular', 'dg-respuesta-explicacion']) {
    assert.notEqual(deLaRespuesta(capitulo, clase), '', `${capitulo.id}: .${clase}`);
  }
  assert.notEqual(capitulo.querySelector('figcaption.dg-diapo-titulo-grafico')?.textContent ?? '', '');
  assert.doesNotMatch(capitulo.textContent, /undefined|NaN|\{[a-z]+\}/u, capitulo.id);
  const tarjetas = capitulo.querySelectorAll('article.dg-esencial-indicador');
  assert.ok(tarjetas.length > 0, `${capitulo.id}: al menos una tarjeta que lo demuestra`);
  for (const tarjeta of tarjetas) {
    assert.notEqual(tarjeta.querySelector('h3')?.textContent ?? '', '', `${capitulo.id}: lo que demuestra`);
    assert.notEqual(tarjeta.querySelector('p.dg-esencial-significado')?.textContent ?? '', '', `${capitulo.id}`);
    assert.match(tarjeta.querySelector('p.dg-esencial-pie')?.textContent ?? '', /^Fuente: \S/u, capitulo.id);
  }
  const pie = deLaRespuesta(capitulo, 'dg-respuesta-pie');
  if (capitulo.id !== 'dg-brecha') {
    assert.match(pie, /^Fuente: \S/u, capitulo.id);
    return;
  }
  assert.equal(pie, '');
  const ambitos = textos(capitulo, 'span.dg-g-indicador small');
  assert.equal(ambitos.length, CON_EL_DOSSIER.filasDeLaBrecha);
  assert.ok(ambitos.every((ambito) => /^Fuente: \S/u.test(ambito)));
}

test('ninguna cifra sin su frase: cada diapositiva responde con palabras y cada tarjeta dice qué mide y su fuente', async (contexto) => {
  const elemento = await abrirLaPagina(contexto, () => new Response(DOSSIER), 'frases');
  assert.equal(elemento('resumen').hidden, true, '«Lo esencial» no se enseña: cada cifra va en su diapositiva');
  assert.equal(elemento('claves').children.length, 0);
  for (const capitulo of capitulosDe(elemento)) {
    comprobarFrasesDelCapitulo(capitulo);
  }
  for (const id of ['empresas', 'uso']) {
    assert.match(deLaRespuesta(capituloDe(elemento, id), 'dg-respuesta-titular'), /de cada 100/u, id);
  }
  // Los puntos se explican: cada diferencia de la brecha dice, debajo, cómo están ellas.
  for (const diferencia of capituloDe(elemento, 'brecha').querySelectorAll('span.dg-g-diferencia')) {
    assert.match(diferencia.querySelector('strong')?.textContent ?? '', /^\d+,\d( puntos|\u00a0%)$/u);
    assert.match(diferencia.querySelector('small')?.textContent ?? '', /^(las mujeres \S|sin diferencia$)/u);
  }
  assert.equal(elemento('capitulos').querySelectorAll('div.dg-diferencia').length, 0, 'sin tarjetas laterales');
});

test('series de empresas desde 2023: sin 2021, con su cifra en cada año y la UE de referencia en los mismos años', async (contexto) => {
  const elemento = await abrirLaPagina(contexto, () => new Response(DOSSIER), 'series');
  const empresas = capituloDe(elemento, 'empresas');
  assert.doesNotMatch(empresas.textContent, /2021|×2,6/u, 'ni 2021 ni cálculos con 2021');
  const linea = nodoDelDom(empresas.querySelector('div.dg-g-lineas'));
  assert.deepEqual(textos(linea, 'p.dg-g-eje span'), ['2023', '2024', '2025'], 'cada año, a la vista');
  assert.deepEqual(textos(linea, 'span.dg-g-punto.dg-g-propio strong'), ['10,7', '14,0', '24,0']);
  const [ue] = linea.querySelectorAll('polyline.dg-g-ue');
  assert.ok(ue?.classList.contains('dg-g-discontinua'), 'la UE, discontinua: es la referencia');
  assert.deepEqual(textos(linea, 'p.dg-g-leyenda span.dg-g-clave'), ['Cataluña', 'Media de la UE-27']);
  // Francia marca 2023 como ruptura de serie: la comparación es la del último año, con su cifra de 2025.
  const francia = filasDeComparacion(nodoDelDom(empresas.querySelector('ul.dg-comparacion-barras'))).find(
    ({ codigo }) => codigo === 'FRA',
  );
  assert.equal(francia?.cifra, '18,2\u00a0%');
});

/**
 * Una comparación de territorios: los cinco de mayor a menor, España con su nombre largo y la media de la UE al final,
 * como referencia, todas las barras en la misma escala de 0 a 100. @param {ElementoDePrueba} lista @param {string} id
 */
function comprobarComparacion(lista, id) {
  const filas = filasDeComparacion(lista);
  assert.equal(filas.length, CON_EL_DOSSIER.territoriosConLaUe, id);
  assert.deepEqual(filas.at(-1), { ...filas.at(-1), codigo: 'EU27_2020', nombre: 'UE-27 (media)' }, 'la UE, al final');
  assert.equal(filas.find(({ codigo }) => codigo === 'ESP')?.nombre, 'España (con Cataluña)');
  assert.equal(filas.find(({ codigo }) => codigo === 'ES51')?.nombre, 'Cataluña');
  const paises = filas.slice(0, -1).map(({ cifra }) => leida(cifra));
  assert.deepEqual(
    paises,
    [...paises].sort((a, b) => b - a),
    `${id}: de mayor a menor; la UE no es un país más`,
  );
  for (const { cifra, ancho } of filas) {
    assert.ok(
      Math.abs(leida(ancho) - leida(cifra)) <= REDONDEO_DE_UN_DECIMAL,
      `${id}: la misma escala de 0 a 100 en todas las barras`,
    );
  }
}

/** Los colores de los datos salen de los tokens y nunca van solos: Cataluña en negrita, la UE separada y discontinua. */
function comprobarColoresDeLasHojas() {
  const tokens = readFileSync(new URL('estilos/tokens.css', WEB), 'utf8');
  for (const token of ['--dato-cataluna', '--dato-ue', '--dato-gris', '--dato-pista']) {
    assert.match(tokens, new RegExp(`${token}: light-dark\\(#[0-9a-f]{6}, #[0-9a-f]{6}\\);`), token);
  }
  const hoja = readFileSync(new URL('estilos/datos-globales.css', WEB), 'utf8');
  assert.match(
    hoja,
    /\.dg-comparacion-fila\[data-territorio="ES51"\] \{\n\s*--dg-barra: var\(--dato-cataluna\);\n\s*color: var\(--dg-barra\);\n\s*font-weight: 600;/u,
    'Cataluña, en su color y en negrita: el color no va solo',
  );
  assert.match(
    hoja,
    /\.dg-comparacion-fila\[data-territorio="EU27_2020"\] \{\n\s*--dg-barra: var\(--dato-ue\);\n\s*border-top: 1px solid/u,
    'la UE, en su color y separada de los países por una raya',
  );
  assert.match(
    readFileSync(new URL('estilos/datos-globales-cataluna.css', WEB), 'utf8'),
    /\.dg-g-discontinua\.dg-g-linea \{\n\s*stroke-dasharray: /u,
  );
  for (const archivo of ['estilos/datos-globales.css', 'estilos/datos-globales-graficos.css']) {
    assert.doesNotMatch(
      readFileSync(new URL(archivo, WEB), 'utf8'),
      /#[0-9a-f]{3,6}\b/iu,
      `${archivo}: ningún color escrito`,
    );
  }
}

test('la comparación: España (con Cataluña), la media de la UE como referencia al final y los colores por su clase', async (contexto) => {
  const elemento = await abrirLaPagina(contexto, () => new Response(DOSSIER), 'comparacion');
  for (const id of ['empresas', 'uso']) {
    comprobarComparacion(nodoDelDom(capituloDe(elemento, id).querySelector('ul.dg-comparacion-barras')), id);
  }
  comprobarColoresDeLasHojas();
});

test('mujeres y hombres no se distinguen solo por el color: su sitio, la leyenda y su nombre, con la diferencia en puntos', async (contexto) => {
  const elemento = await abrirLaPagina(contexto, () => new Response(DOSSIER), 'pesas');
  const cuadro = nodoDelDom(capituloDe(elemento, 'brecha').querySelector('div.dg-g-sinoptico'));
  assert.deepEqual(textos(cuadro, 'p.dg-g-leyenda span.dg-g-clave'), ['Mujeres', 'Hombres']);
  const filas = cuadro.querySelectorAll('div.dg-g-fila');
  assert.equal(filas.length, CON_EL_DOSSIER.filasDeLaBrecha);
  for (const fila of filas) {
    const pares = fila.querySelectorAll('span.dg-g-par');
    assert.deepEqual(
      pares.map((par) => par.querySelector('span.dg-g-barra')?.className),
      ['dg-g-barra dg-g-mujeres', 'dg-g-barra dg-g-hombres'],
      'ellas arriba y ellos abajo, en el orden de la leyenda',
    );
    assert.deepEqual(
      pares.map((par) => par.querySelector('span.solo-lectores')?.textContent),
      ['Mujeres', 'Hombres'],
      'cada cifra, con su nombre para los lectores de pantalla',
    );
  }
  const usan = nodoDelDom(filas.find((fila) => /^Usan la IA generativa/u.test(fila.textContent)));
  assert.deepEqual(textos(usan, 'span.dg-g-par strong'), ['42,9\u00a0%', '49,0\u00a0%']);
  assert.equal(usan.querySelector('strong.dg-g-diferencia-cifra')?.textContent, '6,1 puntos');
  assert.equal(usan.querySelector('span.dg-g-diferencia small')?.textContent, 'las mujeres la usan menos');
});

test('una afirmación exige un punto de ventaja: «por encima de la media europea», «sobre todo» y «más del doble»', async (contexto) => {
  const conVentaja = await abrirLaPagina(contexto, () => new Response(DOSSIER), 'margen');
  const empresas = capituloDe(conVentaja, 'empresas');
  assert.equal(
    empresas.querySelector('article.dg-esencial-indicador h3')?.textContent,
    'Por encima de la media europea',
  );
  assert.match(
    deLaRespuesta(empresas, 'dg-respuesta-explicacion'),
    /Ya están por encima de la media europea \(20,0\)\./u,
  );
  const sinVentaja = await abrirLaPagina(
    contexto,
    () =>
      new Response(
        dossierCon((datos) => {
          const ue = { codigo: 'EU27_2020', indicador: INDICADORES.empresas };
          cambiarCifra(datos, { ...ue, anio: ULTIMO_ANIO, valor: UE_CASI_IGUAL });
          const empresas = { codigo: 'ES51', indicador: INDICADORES.empresas };
          cambiarCifra(datos, { ...empresas, anio: PRIMER_ANIO, valor: EMPRESAS_EN_2023_SIN_DOBLAR });
          const manual = { codigo: 'ES51', indicador: INDICADORES.manual };
          cambiarCifra(datos, { ...manual, anio: ULTIMO_ANIO, valor: MANUAL_CASI_IGUAL });
        }),
      ),
    'sin-margen',
  );
  const empresasSin = capituloDe(sinVentaja, 'empresas');
  assert.equal(empresasSin.querySelector('article.dg-esencial-indicador h3')?.textContent, 'Comparada con Europa');
  assert.doesNotMatch(empresasSin.textContent, /por encima/u, 'medio punto no es estar por encima');
  assert.match(deLaRespuesta(empresasSin, 'dg-respuesta-explicacion'), /La media europea es 23,5\.$/u);
  assert.equal(deLaRespuesta(empresasSin, 'dg-respuesta-titular'), '24 de cada 100, más que en 2023.');
  const usoSin = capituloDe(sinVentaja, 'uso');
  assert.equal(deLaRespuesta(usoSin, 'dg-respuesta-titular'), '24 de cada 100 personas que usan internet.');
  assert.doesNotMatch(deLaRespuesta(usoSin, 'dg-respuesta-explicacion'), /veces más/u);
});

test('sin un dato, el capítulo no deja huecos ni cifras inventadas', async (contexto) => {
  const texto = dossierCon((datos) => {
    const espana = definido(datos.territorios.find(({ codigo }) => codigo === 'ESP'));
    espana.valores = espana.valores.filter(({ indicador }) => indicador !== INDICADORES.personasTrabajo);
  });
  const elemento = await abrirLaPagina(contexto, () => new Response(texto), 'sin-trabajo');
  const uso = capituloDe(elemento, 'uso');
  assert.doesNotMatch(uso.textContent, /undefined|NaN|\{[a-z]+\}/u);
  const filas = filasDeComparacion(nodoDelDom(uso.querySelector('ul.dg-comparacion-barras')));
  assert.equal(filas.length, CON_EL_DOSSIER.territoriosConLaUe, 'España no desaparece en silencio');
  assert.deepEqual(filas.at(-2), {
    codigo: 'ESP',
    nombre: 'España (con Cataluña)',
    cifra: null,
    ancho: null,
  });
  const espana = nodoDelDom(
    uso.querySelectorAll('li.dg-comparacion-fila').find((fila) => fila.textContent.startsWith('España')),
  );
  assert.equal(espana.querySelector('small')?.textContent, es['datos-globales.anual.sin-dato']);
});

/**
 * El nombre que lee el lector de pantalla justo antes de una cifra, o null si no lo hay.
 * @param {ElementoDePrueba | null} cifra
 */
function nombreAntesDe(cifra) {
  const hermanos = nodoDelDom(cifra?.parentElement).children;
  const previo = hermanos[hermanos.indexOf(nodoDelDom(cifra)) - 1];
  return previo?.classList.contains('solo-lectores') ? previo.textContent : null;
}

test('el reparto y el salario de la brecha también nombran cada cifra para los lectores de pantalla', async (contexto) => {
  for (const { pagina, vez } of [
    { pagina: PAGINA, vez: 'nombres' },
    { pagina: PAGINA_UE, vez: 'nombres-ue' },
  ]) {
    const elemento = await abrirLaPagina(contexto, () => new Response(DOSSIER), vez, { pagina });
    const brecha = capituloDe(elemento, 'brecha');
    const reparto = nodoDelDom(brecha.querySelector('div.dg-g-reparto')).querySelectorAll('div.dg-g-fila');
    assert.ok(reparto.length > 0);
    for (const fila of reparto) {
      assert.deepEqual(
        [fila.querySelector('strong.dg-g-reparto-cifra'), fila.querySelector('strong.dg-g-fuera')].map(nombreAntesDe),
        ['Mujeres', 'Hombres'],
        `${vez}: la cifra de dentro es la de ellas y la de fuera, la de ellos`,
      );
    }
    const salario = nodoDelDom(brecha.querySelector('div.dg-g-cien')).querySelectorAll('div.dg-g-fila');
    assert.ok(salario.length > 0);
    for (const fila of salario) {
      assert.deepEqual(
        [fila.querySelector('span.dg-g-cien-parte'), fila.querySelector('strong.dg-g-fuera')].map(nombreAntesDe),
        ['Salario de las mujeres', 'Brecha con los hombres'],
        `${vez}: lo que cobran ellas y lo que les falta`,
      );
    }
  }
});

test('sin la cifra de la UE, la explicación de las empresas no la nombra ni deja la frase a medias', async (contexto) => {
  const texto = dossierCon((datos) => {
    const ue = definido(datos.territorios.find(({ codigo }) => codigo === 'EU27_2020'));
    ue.valores = ue.valores.filter(({ indicador, anio }) => indicador !== INDICADORES.empresas || anio !== ULTIMO_ANIO);
  });
  const elemento = await abrirLaPagina(contexto, () => new Response(texto), 'sin-ue');
  const empresas = capituloDe(elemento, 'empresas');
  assert.equal(
    deLaRespuesta(empresas, 'dg-respuesta-explicacion'),
    'En Cataluña, las empresas de 10 o más personas que usan alguna tecnología de IA han pasado de 10,7 de cada 100 en 2023 a 24,0.',
  );
  assert.equal(empresas.querySelector('article.dg-esencial-indicador h3')?.textContent, 'Comparada con Europa');
  const filas = filasDeComparacion(nodoDelDom(empresas.querySelector('ul.dg-comparacion-barras')));
  assert.deepEqual(filas.at(-1), { codigo: 'EU27_2020', nombre: 'UE-27 (media)', cifra: null, ancho: null });
  assert.equal(empresas.querySelectorAll('polyline.dg-g-ue').length, 0, 'sin la línea de la UE a medias');
  const { cambiarIdioma } = await import('../../web/scripts/idioma.js');
  await cambiarIdioma('ca');
  try {
    assert.equal(
      deLaRespuesta(empresas, 'dg-respuesta-explicacion'),
      'A Catalunya, les empreses de 10 persones o més que fan servir alguna tecnologia d’IA han passat de 10,7 de cada 100 el 2023 a 24,0.',
    );
  } finally {
    await cambiarIdioma('es');
  }
});

test('en catalán se reescriben las preguntas, las respuestas, los nombres y los rótulos de los gráficos', async (contexto) => {
  const elemento = await abrirLaPagina(contexto, () => new Response(DOSSIER), 'catalan');
  const { cambiarIdioma } = await import('../../web/scripts/idioma.js');
  await cambiarIdioma('ca');
  try {
    const empresas = capituloDe(elemento, 'empresas');
    const pregunta = empresas.querySelector('p.dg-pregunta')?.textContent;
    assert.equal(pregunta, ca['datos-globales.diapo.empresas.pregunta']);
    assert.notEqual(pregunta, es['datos-globales.diapo.empresas.pregunta']);
    assert.equal(deLaRespuesta(empresas, 'dg-respuesta-titular'), '24 de cada 100, més del doble que el 2023.');
    assert.ok(textos(empresas, 'li.dg-comparacion-fila span').includes('Espanya (amb Catalunya)'));
    assert.equal(
      elemento('indice').querySelector('span.dg-indice-pregunta')?.textContent,
      ca['datos-globales.diapo.empleo.pregunta'],
    );
    assert.deepEqual(textos(empresas, 'p.dg-g-leyenda span.dg-g-clave'), ['Catalunya', 'Mitjana de la UE-27']);
    const brecha = capituloDe(elemento, 'brecha');
    assert.deepEqual(textos(brecha, 'span.dg-g-par span.solo-lectores').slice(0, 2), ['Dones', 'Homes']);
    assert.equal(empresas.querySelector('p.dg-volver a')?.textContent, 'Tornar a les preguntes');
  } finally {
    await cambiarIdioma('es');
  }
});

test('si los datos no llegan, lo dice el estado y no se enseña ninguna cifra', async (contexto) => {
  const aviso = contexto.mock.method(console, 'warn', () => {});
  for (const { pagina, vez } of [
    { pagina: PAGINA, vez: 'sin-datos' },
    { pagina: PAGINA_UE, vez: 'sin-datos-ue' },
  ]) {
    const elemento = await abrirLaPagina(contexto, () => new Response('', { status: 404 }), vez, { pagina });
    assert.match(elemento('estado').textContent, /^Los datos globales no están disponibles ahora/);
    assert.equal(elemento('capitulos').children.length, 0);
    assert.equal(elemento('indice').children.length, 0);
    if (elemento.tiene('consultadas')) {
      assert.equal(elemento('consultadas').textContent, '', 'sin datos tampoco hay fecha de consulta');
    }
  }
  assert.equal(aviso.mock.calls.length, 2, 'cada fallo deja su aviso técnico');
});

// ---------- La página «Unión Europea» ----------

/** Abre la página de la UE. @param {import('node:test').TestContext} contexto @param {string} texto @param {string} vez */
function abrirLaUe(contexto, texto, vez) {
  return abrirLaPagina(contexto, () => new Response(texto), vez, { pagina: PAGINA_UE });
}

test('la UE: ocho capítulos con las preguntas de Cataluña, la primera sobre la UE, y la UE como protagonista', async (contexto) => {
  const elemento = await abrirLaUe(contexto, DOSSIER, 'ue');
  const capitulos = capitulosDe(elemento);
  assert.deepEqual(
    capitulos.map((capitulo) => capitulo.id),
    CAPITULOS.map((id) => `dg-${id}`),
  );
  assert.deepEqual(
    capitulos.map((capitulo) => capitulo.querySelector('h2 span.dg-capitulo-numero')?.textContent),
    ['01', '02', '03', '04', '05', '06', '07', '08'],
  );
  assert.deepEqual(textos(elemento('capitulos'), 'p.dg-pregunta'), [
    '¿Cuánta gente trabaja en la UE, y en qué?',
    ...PREGUNTAS.slice(1),
  ]);
  assert.equal(elemento('indice').querySelectorAll('li a').length, CON_EL_DOSSIER.capitulos);
  comprobarFocoYVuelta(capitulos);
  const empresas = capituloDe(elemento, 'empresas');
  assert.equal(deLaRespuesta(empresas, 'dg-respuesta-titular'), '20 de cada 100, más del doble que en 2023.');
  const filas = empresas.querySelectorAll('li.dg-comparacion-fila');
  assert.ok(
    filas
      .find((fila) => fila.getAttribute('data-territorio') === 'EU27_2020')
      ?.classList.contains('dg-comparacion-fila--propia'),
    'la UE, la fila propia',
  );
  assert.ok(filas.at(-1)?.classList.contains('dg-comparacion-fila--referencia'), 'Cataluña, la referencia al final');
  assert.equal(filas.at(-1)?.getAttribute('data-territorio'), 'ES51');
  const html = readFileSync(new URL('datos-globales-ue.html', WEB), 'utf8');
  assert.match(html, /<h1 data-texto="datos-globales\.ue\.titulo">La Unión Europea<\/h1>/);
  assert.match(html, /<p data-texto="datos-globales\.ue\.esencial\.nota"/);
  assert.doesNotMatch(readFileSync(new URL('datos-globales.html', WEB), 'utf8'), /id="datos-globales-ue"/);
});

test('la UE: la serie de empresas empieza en 2023, sin «×2,6» ni «En 2021 eran 8», con su cifra en cada año', async (contexto) => {
  const elemento = await abrirLaUe(contexto, DOSSIER, 'ue-empresas');
  const empresas = capituloDe(elemento, 'empresas');
  assert.doesNotMatch(empresas.textContent, /2021|×2,6|eran 8/u);
  const linea = nodoDelDom(empresas.querySelector('div.dg-g-lineas'));
  assert.deepEqual(textos(linea, 'span.dg-g-punto strong'), ['8,1\u00a0%', '13,5\u00a0%', '20,0\u00a0%']);
  assert.deepEqual(textos(linea, 'p.dg-g-eje span'), ['2023', '2025'], 'del primer año comparable al último');
  assert.match(deLaRespuesta(empresas, 'dg-respuesta-explicacion'), /de 8,1 de cada 100 en 2023 a 20,0\./u);
});

test('la UE: sin una cifra, el título no afirma ni la tarjeta la pinta; nunca escribe un 0', async (contexto) => {
  const quitadas = new Set(['empresas-ia-250-o-mas', 'ia-generativa-no-la-usa-privacidad-seguridad']);
  const texto = dossierCon((datos) => {
    const ue = definido(datos.territorios.find(({ codigo }) => codigo === 'EU27_2020'));
    ue.valores = ue.valores.filter(({ indicador }) => !quitadas.has(indicador));
  });
  const completa = await abrirLaUe(contexto, DOSSIER, 'ue-con');
  const elemento = await abrirLaUe(contexto, texto, 'ue-sin');
  const empresas = capituloDe(elemento, 'empresas');
  assert.match(capituloDe(completa, 'empresas').textContent, /En las grandes empresas, más de la mitad/u);
  assert.doesNotMatch(
    empresas.textContent,
    /En las grandes empresas/u,
    'sin la cifra de las grandes, nada sobre ellas',
  );
  const uso = capituloDe(elemento, 'uso');
  const motivos = (/** @type {ElementoDePrueba} */ capitulo) =>
    textos(nodoDelDom(capitulo.querySelectorAll('article.dg-esencial-indicador')[1]), 'span.dg-g-etiqueta');
  assert.equal(motivos(uso).length, motivos(capituloDe(completa, 'uso')).length - 1, 'el motivo sin cifra no sale');
  for (const capitulo of [empresas, uso]) {
    assert.doesNotMatch(
      capitulo.textContent,
      /(?<![\d,.])0(,0)?(\u00a0%| de cada 100)/u,
      'ninguna cifra inventada como 0',
    );
    assert.doesNotMatch(capitulo.textContent, /undefined|NaN|\{[a-z]+\}/u);
  }
});

test('cada indicador que nombran los capítulos existe en los datos publicados: una errata no vacía un capítulo', async (contexto) => {
  const { documento } = paginaDePrueba();
  navegadorDePrueba(contexto, { document: documento });
  const { INDICADORES_UE } = await import('../../web/scripts/datos-globales/union-europea-indicadores.js');
  const publicados = leerDatosGlobales(JSON.parse(PUBLICADOS));
  const ids = new Set(publicados.indicadores.map(({ id }) => id));
  assert.deepEqual(
    [...Object.values(INDICADORES), ...Object.values(INDICADORES_UE)].filter((id) => !ids.has(id)),
    [],
  );
});

test('la ficha de un indicador que no está en los datos no lo marca «medido»: dice que no hay cifra', async (contexto) => {
  const { documento } = paginaDePrueba();
  navegadorDePrueba(contexto, { document: documento });
  const { marcaDeIndicador } = await import('../../web/scripts/datos-globales/seccion.js');
  const datos = leerDatosGlobales(muestra());
  assert.equal(marcaDeIndicador(datos, 'no-esta-en-los-datos').textContent, es['datos-globales.sin-cifra']);
  assert.notEqual(marcaDeIndicador(datos, INDICADORES.empresas).textContent, es['datos-globales.sin-cifra']);
});

test('paginación: un capítulo por página, con los números del índice, aria-current y el paso anunciado', async (contexto) => {
  const elemento = await abrirLaPagina(contexto, () => new Response(DOSSIER), 'paginas');
  const botones = elemento('paginas-lista').querySelectorAll('button.dg-pagina');
  assert.deepEqual(
    botones.map((boton) => boton.textContent),
    ['1', '2', '3', '4', '5', '6', '7', '8'],
  );
  assert.equal(elemento('paginas').hidden, false);
  assert.deepEqual(
    capitulosDe(elemento).map((capitulo) => capitulo.hidden),
    [false, true, true, true, true, true, true, true],
  );
  assert.equal(botones[0]?.getAttribute('aria-current'), 'page');
  assert.equal(botones[1]?.getAttribute('aria-label'), 'Apartado 02');
  botones[1]?.dispatchEvent(new Event('click'));
  assert.deepEqual(
    capitulosDe(elemento).map((capitulo) => capitulo.hidden),
    [true, false, true, true, true, true, true, true],
  );
  assert.equal(botones[1]?.getAttribute('aria-current'), 'page');
  assert.equal(botones[0]?.getAttribute('aria-current'), null);
  assert.equal(elemento('pagina-estado').textContent, 'Apartado 02');
  for (const archivo of ['datos-globales.html', 'datos-globales-ue.html']) {
    const html = readFileSync(new URL(archivo, WEB), 'utf8');
    assert.match(html, /<p class="solo-lectores" id="datos-globales-pagina-estado" role="status"><\/p>/, archivo);
    assert.ok(
      html.indexOf('id="datos-globales-capitulos"') < html.indexOf('id="datos-globales-paginas"'),
      `${archivo}: la barra, después de los capítulos`,
    );
  }
});

test('paginación: una dirección con fragmento abre la página de su capítulo', async (contexto) => {
  const elemento = await abrirLaPagina(contexto, () => new Response(DOSSIER), 'fragmento', {
    hash: '#dg-salarios-titulo',
  });
  assert.deepEqual(
    capitulosDe(elemento).map((capitulo) => capitulo.hidden),
    [true, true, false, true, true, true, true, true],
  );
  assert.equal(elemento('paginas-lista').querySelectorAll('button.dg-pagina')[2]?.getAttribute('aria-current'), 'page');
});

test('paginación en la UE: ocho páginas, una por pregunta', async (contexto) => {
  const elemento = await abrirLaPagina(contexto, () => new Response(DOSSIER), 'ue-paginas', { pagina: PAGINA_UE });
  assert.equal(elemento('paginas-lista').querySelectorAll('button.dg-pagina').length, CON_EL_DOSSIER.capitulos);
  assert.equal(capitulosDe(elemento).filter((capitulo) => !capitulo.hidden).length, 1);
});

test('la pestaña de esta página se llama «Cataluña» (y «Catalunya»), en las tres páginas y en el mismo orden', () => {
  for (const archivo of ['datos-globales.html', 'datos-globales-ue.html', 'datos-globales-mundo.html']) {
    const html = readFileSync(new URL(archivo, WEB), 'utf8');
    assert.match(html, /data-texto="datos-globales\.pestanas\.paises"\s*>Cataluña<\/a/u, archivo);
    assert.doesNotMatch(html, /Cataluña y países/u, archivo);
  }
  assert.equal(es['datos-globales.pestanas.paises'], 'Cataluña');
});

test('paginación: «Anterior» y «Siguiente» con su nombre en castellano y catalán, desactivados en los extremos', async (contexto) => {
  const elemento = await abrirLaPagina(contexto, () => new Response(DOSSIER), 'pasos');
  const [anterior, siguiente] = elemento('paginas-lista').querySelectorAll('button.dg-paso');
  assert.ok(anterior && siguiente);
  assert.equal(anterior.getAttribute('aria-label'), 'Página anterior');
  assert.equal(anterior.hasAttribute('disabled'), true);
  siguiente.dispatchEvent(new Event('click'));
  assert.deepEqual(
    capitulosDe(elemento)
      .map((capitulo) => capitulo.hidden)
      .slice(0, 2),
    [true, false],
    'avanza',
  );
  assert.equal(elemento('pagina-estado').textContent, 'Apartado 02');
  assert.equal(anterior.hasAttribute('disabled'), false);
  anterior.dispatchEvent(new Event('click'));
  assert.equal(capitulosDe(elemento)[0]?.hidden, false, 'retrocede');
  for (const _ of capitulosDe(elemento)) {
    siguiente.dispatchEvent(new Event('click'));
  }
  assert.equal(siguiente.hasAttribute('disabled'), true, 'en la última, «Siguiente» desactivado');
  const { cambiarIdioma } = await import('../../web/scripts/idioma.js');
  await cambiarIdioma('ca');
  try {
    assert.deepEqual(
      [anterior, siguiente].map((paso) => paso.getAttribute('aria-label')),
      ['Pàgina anterior', 'Pàgina següent'],
    );
  } finally {
    await cambiarIdioma('es');
  }
});

/**
 * En el HTML de las dos páginas, los desplegables van cerrados y sin número; la de la UE titula «Fuentes» el suyo, que
 * va después de los capítulos y de su paginación.
 */
function comprobarDesplegablesEnElHtml() {
  for (const archivo of ['datos-globales.html', 'datos-globales-ue.html']) {
    const html = readFileSync(new URL(archivo, WEB), 'utf8');
    const desplegables = [...html.matchAll(/<details class="dg-desplegable"([^>]*)>/g)].map(
      ([, atributos]) => atributos ?? '',
    );
    assert.ok(
      desplegables.every((atributos) => !/\bopen\b/.test(atributos)),
      `${archivo}: cerrados por defecto`,
    );
    const resumenes = [...html.matchAll(/<summary class="dg-desplegable-resumen"[\s\S]*?<\/summary/g)].map(
      ([resumen]) => resumen.replace(/<[^>]*>|\s+/g, ' ').trim(),
    );
    assert.equal(resumenes.length, desplegables.length, archivo);
    for (const resumen of resumenes) {
      assert.doesNotMatch(resumen, /\d/u, `${archivo}: «${resumen}», sin número`);
    }
  }
  const ue = readFileSync(new URL('datos-globales-ue.html', WEB), 'utf8');
  assert.match(ue, /<details class="dg-desplegable" id="datos-globales-fuentes-desplegable">/u);
  assert.match(ue, /<h2 id="t-dg-fuentes"\s*><span data-texto="datos-globales\.fuentes\.titulo">Fuentes<\/span><\/h2/u);
  assert.ok(
    ue.indexOf('id="datos-globales-paginas"') < ue.indexOf('id="datos-globales-fuentes"'),
    'Fuentes, abajo del todo',
  );
}

test('Fuentes de la UE: desplegable cerrado, sin número y abajo del todo; ningún desplegable se abre solo', async (contexto) => {
  comprobarDesplegablesEnElHtml();
  const cerrada = await abrirLaUe(contexto, DOSSIER, 'desplegables');
  assert.equal(cerrada('fuentes-desplegable').hasAttribute('open'), false);
  // Abierto, el recuadro lateral de un desplegable no puede pasar del ancho del dossier (se salía a 2000 px).
  const hoja = readFileSync(new URL('estilos/datos-globales.css', WEB), 'utf8');
  assert.match(
    hoja,
    /\.dg-desplegable-cuerpo\.dg-dos-columnas \{\n\s*grid-template-columns: minmax\(0, 1\.5fr\) minmax\(0, 1fr\);/u,
  );
  assert.match(hoja, /\.pagina\.dg-dossier--datos \{\n\s*max-width: 1296px;/u);
});
