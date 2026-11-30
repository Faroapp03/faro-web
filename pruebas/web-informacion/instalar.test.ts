// La página «Instalar Faro» (instalar.html y scripts/instalar.js) sobre el HTML real en el doble: una sola página, sin
// pestañas, con una parte por navegador (#chromium, #safari y #firefox), el botón que abre la ventana de instalación
// del navegador (prompt() de beforeinstallprompt) o, si no la ofrece (Brave), los pasos de ese navegador, «Faro ya está
// instalado» como aplicación y la confirmación tras appinstalled. Cada prueba carga una instalacion.js propia: guarda
// estado y oyentes desde que se carga. Estilos y la ventana real del navegador, en las capturas.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, type TestContext, test } from 'node:test';
import { type DefaultTreeAdapterTypes, defaultTreeAdapter, parse } from 'parse5';
import es from '../../web/idiomas/es.js';
import { registrarDiccionario } from '../../web/scripts/textos.js';
import { navegador } from '../web-controles/ayudas.js';
import { Texto } from '../web-informe-lectura/dom-doble.ts';
import { Pieza, VISTA } from './etapas-doble.ts';

const SITIO = new URL('../../web/scripts/sitio.js', import.meta.url).href;
const INSTALAR = new URL('../../web/scripts/instalar.js', import.meta.url);
const PAGINA = readFileSync(new URL('../../web/instalar.html', import.meta.url), 'utf8');
/** Los módulos con estado propio que cada carga de instalar.js recibe nuevos, con su misma marca. */
const CON_ESTADO = new Set(['./instalacion.js']);
/** Las partes de la página, en su orden: id y título en castellano. */
const PARTES = [
  ['chromium', 'Chrome, Edge y Brave'],
  ['safari', 'Safari'],
  ['firefox', 'Firefox'],
] as const;
/** Los pasos de los navegadores Chromium, en el orden de la página. */
const TODOS_LOS_PASOS = ['chrome', 'edge', 'brave'];
/** Vueltas para que terminen la ventana simulada del navegador y sus avisos. */
const VUELTAS = 4;

const hooks = registerHooks({
  resolve(especificador, contexto, siguiente) {
    const padre = contexto.parentURL ?? '';
    if (padre.startsWith(`${INSTALAR.href}?`) && CON_ESTADO.has(especificador)) {
      return { url: `${new URL(especificador, padre).href}${new URL(padre).search}`, shortCircuit: true };
    }
    return siguiente(especificador, contexto);
  },
  load(url, contexto, siguiente) {
    // El idioma, el menú y lo demás común los inicia sitio.js, que aquí no hace falta: el diccionario lo registra la
    // prueba.
    if (url === SITIO) {
      return { format: 'module', source: '', shortCircuit: true };
    }
    return siguiente(url, contexto);
  },
});
after(() => hooks.deregister());
registrarDiccionario('es', es);

let instancia = 0;

/** Las piezas de instalar.html que se ven u ocultan según el navegador y el estado. */
const PIEZAS = ['instalar-accion', 'instalar-nota', 'instalar-abierta', 'instalar-instalada', 'instalar-pasos'];

/** El árbol de parse5 como piezas del doble: elementos y textos; comentarios fuera. */
function convertir(nodo: DefaultTreeAdapterTypes.Element): Pieza {
  const pieza = new Pieza(nodo.tagName);
  for (const { name, value } of nodo.attrs) {
    pieza.setAttribute(name, value);
  }
  for (const hijo of nodo.childNodes) {
    if (defaultTreeAdapter.isElementNode(hijo)) {
      pieza.append(convertir(hijo));
    } else if (defaultTreeAdapter.isTextNode(hijo)) {
      pieza.append(new Texto(hijo.value));
    }
  }
  return pieza;
}

/**
 * instalar.html en el doble, con el fragmento de partida, su ventana y una historia que apunta cualquier cambio de la
 * dirección; instalar.js aún sin cargar.
 */
function abrirPagina(t: TestContext, fragmento = '') {
  const raizHtml = parse(PAGINA).childNodes.find(defaultTreeAdapter.isElementNode);
  assert.ok(raizHtml);
  const raiz = convertir(raizHtml);
  const ventana = Object.assign(new EventTarget(), {
    scrollY: VISTA,
    scrollTo: ({ top }: { top: number }) => {
      ventana.scrollY = top;
    },
  });
  const ubicacion = { hash: fragmento };
  const apuntadas: string[] = [];
  const apuntar = (_estado: unknown, _titulo: string, url: string) => {
    apuntadas.push(url);
    ubicacion.hash = url;
  };
  const buscar = (id: string) => (raiz.querySelectorAll('*') as Pieza[]).find((pieza) => pieza.id === id) ?? null;
  navegador(t, {
    document: {
      baseURI: 'https://ejemplo.invalid/instalar.html',
      documentElement: raiz,
      querySelectorAll: (selector: string) => raiz.querySelectorAll(selector),
      querySelector: (selector: string) => raiz.querySelector(selector),
      getElementById: buscar,
      createElement: (etiqueta: string) => new Pieza(etiqueta),
      createTextNode: (texto: string) => new Texto(texto),
    },
    window: ventana,
    location: ubicacion,
    history: { pushState: apuntar, replaceState: apuntar },
    HTMLElement: Pieza,
    Element: Pieza,
  });
  Pieza.enfocado = null;
  Pieza.desplazadas = [];
  return { raiz, porId: (id: string) => buscar(id) as Pieza, ventana, ubicacion, apuntadas };
}

interface Navegador {
  /** Si conoce beforeinstallprompt ('onbeforeinstallprompt' in window), como Chrome y Edge. */
  conEvento?: boolean;
  /** Las marcas de navigator.userAgentData (solo Chromium, también Brave); sin ellas, no lo tiene. */
  marcas?: string[];
  /** Si expone navigator.brave, la interfaz propia de Brave. */
  brave?: boolean;
  fragmento?: string;
  /** Faro abierto como aplicación instalada (display-mode: standalone). */
  comoAplicacion?: boolean;
}

/** Brave en el ordenador: userAgentData y navigator.brave, sin beforeinstallprompt. */
const BRAVE: Navegador = { marcas: ['Brave', 'Chromium', 'Not=A?Brand'], brave: true };
/** Chrome: userAgentData con su marca y beforeinstallprompt. */
const CHROME: Navegador = { marcas: ['Google Chrome', 'Chromium', 'Not=A?Brand'], conEvento: true };

/** instalar.html en el doble, con un navegador de esas capacidades, y su módulo ya en marcha. */
async function abrir(t: TestContext, opciones: Navegador = {}) {
  const { conEvento = false, marcas, brave = false, fragmento = '', comoAplicacion = false } = opciones;
  const pagina = abrirPagina(t, fragmento);
  if (conEvento) {
    Object.assign(pagina.ventana, { onbeforeinstallprompt: null });
  }
  const modo = Object.assign(new EventTarget(), { matches: comoAplicacion });
  Object.defineProperty(globalThis.document, 'activeElement', {
    configurable: true,
    get: () => Pieza.enfocado?.pieza ?? null,
  });
  const datos = marcas ? { userAgentData: { brands: marcas.map((brand) => ({ brand, version: '1' })) } } : {};
  navegador(t, {
    matchMedia: () => modo,
    HTMLButtonElement: Pieza,
    navigator: { ...datos, ...(brave ? { brave: { isBrave: async () => true } } : {}) },
  });
  await import(`${INSTALAR.href}?prueba=${++instancia}`);
  const visibles = () => PIEZAS.filter((id) => !pagina.porId(id).hidden);
  /** Los navegadores cuyos pasos se ven. */
  const pasosVisibles = () =>
    (pagina.porId('instalar-pasos').querySelectorAll('[data-navegador]') as Pieza[])
      .filter((paso) => !paso.hidden)
      .map((paso) => paso.dataset.navegador);
  return { ...pagina, modo, visibles, pasosVisibles, boton: pagina.porId('instalar-boton') };
}

type Pagina = Awaited<ReturnType<typeof abrir>>;

/** Deja terminar las promesas de la ventana simulada y de sus avisos. */
async function asentar() {
  for (let vuelta = 0; vuelta < VUELTAS; vuelta++) {
    await new Promise((listo) => setImmediate(listo));
  }
}

/** El navegador ofrece su ventana: un beforeinstallprompt con prompt() y la respuesta de la persona. */
function ofrecerVentana(t: TestContext, { ventana }: Pagina, respuesta = 'accepted') {
  const prompt = t.mock.fn(async () => {});
  const peticion = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt,
    userChoice: Promise.resolve({ outcome: respuesta }),
  });
  ventana.dispatchEvent(peticion);
  return { prompt, peticion };
}

test('el HTML tiene una parte por navegador, sin pestañas, y sin JavaScript se ven los pasos de todos', (t) => {
  const { raiz, porId } = abrirPagina(t);
  assert.equal(raiz.querySelector('[data-etapas]'), null, 'sin pestañas');
  const partes = raiz.querySelectorAll('section.instalar-seccion') as Pieza[];
  assert.deepEqual(
    partes.map((parte) => [parte.id, parte.querySelector('h2')?.textContent]),
    PARTES.map(([id, nombre]) => [id, nombre]),
  );
  // Cada parte se nombra con su título: #chromium, #safari y #firefox llevan a una región con nombre.
  for (const parte of partes) {
    assert.equal(parte.getAttribute('aria-labelledby'), parte.querySelector('h2')?.id, parte.id);
  }
  assert.deepEqual(
    PIEZAS.filter((id) => !porId(id).hidden),
    ['instalar-pasos'],
  );
  assert.deepEqual(
    (porId('instalar-pasos').querySelectorAll('[data-navegador]') as Pieza[])
      .filter((paso) => !paso.hidden)
      .map((paso) => paso.dataset.navegador),
    TODOS_LOS_PASOS,
  );
  assert.ok(porId('instalar-boton').closest('#instalar-accion'));
  assert.ok(porId('contenido').hasAttribute('data-instalar'), 'la marca que deja el menú sin su enlace');
});

test('Brave (userAgentData, sin beforeinstallprompt): el botón, sin tocar la dirección ni la vista', async (t) => {
  const pagina = await abrir(t, BRAVE);
  assert.deepEqual(pagina.visibles(), ['instalar-accion']);
  assert.equal(pagina.boton.textContent, es['instalar.boton']);
  assert.deepEqual(pagina.apuntadas, []);
  assert.deepEqual(Pieza.desplazadas, [], 'abrir sin fragmento no mueve la vista');
  assert.equal(pagina.ventana.scrollY, VISTA);
});

test('Brave sin ventana del navegador: el botón despliega sus pasos, con el foco en ellos y anunciados', async (t) => {
  const pagina = await abrir(t, BRAVE);
  pagina.boton.focus();
  pagina.boton.dispatchEvent(new Event('click'));
  await asentar();
  assert.deepEqual(pagina.visibles(), ['instalar-accion', 'instalar-pasos']);
  assert.deepEqual(pagina.pasosVisibles(), ['brave']);
  assert.equal(Pieza.enfocado?.pieza, pagina.porId('instalar-pasos'));
  assert.equal(pagina.porId('instalar-estado').getAttribute('aria-live'), 'polite');
  const pasos = pagina.porId('instalar-pasos').textContent;
  assert.ok(pasos.includes('«Instalar Faro…»'));
  assert.ok(pasos.includes(es['instalar.ya-instalada'] ?? '-'));
});

test('Chrome con userAgentData pero sin beforeinstallprompt (ya instalado): botón y, al pulsar, sus pasos', async (t) => {
  const pagina = await abrir(t, { marcas: ['Google Chrome', 'Chromium'] });
  assert.deepEqual(pagina.visibles(), ['instalar-accion']);
  pagina.boton.dispatchEvent(new Event('click'));
  await asentar();
  assert.deepEqual(pagina.pasosVisibles(), ['chrome']);
});

test('un Chromium sin marca conocida enseña los pasos de los tres', async (t) => {
  const pagina = await abrir(t, { conEvento: true });
  assert.deepEqual(pagina.visibles(), ['instalar-accion']);
  pagina.boton.dispatchEvent(new Event('click'));
  await asentar();
  assert.deepEqual(pagina.pasosVisibles(), TODOS_LOS_PASOS);
});

test('Safari y Firefox (sin userAgentData ni beforeinstallprompt): la parte de Chromium, con los pasos y sin botón', async (t) => {
  const pagina = await abrir(t);
  assert.deepEqual(pagina.visibles(), ['instalar-pasos']);
  assert.deepEqual(pagina.pasosVisibles(), TODOS_LOS_PASOS);
});

test('con un fragmento (#chromium, #safari o #firefox), la página no lo cambia ni mueve la vista', async (t) => {
  for (const [id] of PARTES) {
    for (const opciones of [BRAVE, {}]) {
      const pagina = await abrir(t, { ...opciones, fragmento: `#${id}` });
      assert.ok(pagina.porId(id), id);
      assert.equal(pagina.ubicacion.hash, `#${id}`);
      assert.deepEqual(pagina.apuntadas, [], id);
      assert.deepEqual(Pieza.desplazadas, [], id);
      assert.equal(pagina.ventana.scrollY, VISTA, id);
    }
  }
});

test('con la ventana del navegador, el botón la abre (prompt) y, si se acepta, confirma la instalación', async (t) => {
  const pagina = await abrir(t, CHROME);
  const { prompt, peticion } = ofrecerVentana(t, pagina);
  assert.equal(peticion.defaultPrevented, true);
  assert.deepEqual(pagina.visibles(), ['instalar-accion', 'instalar-nota']);
  assert.equal(prompt.mock.callCount(), 0, 'la ventana solo se abre con el gesto');
  pagina.boton.focus();
  pagina.boton.dispatchEvent(new Event('click'));
  await asentar();
  assert.equal(prompt.mock.callCount(), 1);
  assert.deepEqual(pagina.visibles(), ['instalar-instalada']);
  assert.equal(pagina.porId('instalar-instalada').textContent, es['instalar.instalada']);
  assert.equal(Pieza.enfocado?.pieza, pagina.porId('instalar-instalada'), 'el foco no se pierde con el botón');
});

test('si la persona no acepta, el botón sigue y, al pulsarlo de nuevo, enseña los pasos', async (t) => {
  const pagina = await abrir(t, CHROME);
  const { prompt } = ofrecerVentana(t, pagina, 'dismissed');
  pagina.boton.dispatchEvent(new Event('click'));
  await asentar();
  assert.equal(prompt.mock.callCount(), 1);
  assert.deepEqual(pagina.visibles(), ['instalar-accion']);
  pagina.boton.dispatchEvent(new Event('click'));
  await asentar();
  assert.equal(prompt.mock.callCount(), 1);
  assert.deepEqual(pagina.visibles(), ['instalar-accion', 'instalar-pasos']);
});

test('appinstalled (instalado desde la barra de direcciones): «Faro está instalado», sin botón', async (t) => {
  const pagina = await abrir(t, CHROME);
  ofrecerVentana(t, pagina);
  pagina.ventana.dispatchEvent(new Event('appinstalled'));
  assert.deepEqual(pagina.visibles(), ['instalar-instalada']);
});

test('abierto como aplicación (display-mode: standalone): «Faro ya está instalado», sin botón', async (t) => {
  const pagina = await abrir(t, { ...BRAVE, comoAplicacion: true });
  assert.deepEqual(pagina.visibles(), ['instalar-abierta']);
  assert.equal(pagina.porId('instalar-abierta').textContent, es['instalar.abierta']);
});
