// Pestañas, enlaces, citas, controles y textos ES/CA de «Qué es Faro»; lo técnico de antes está en «Faro por dentro».
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import ca from '../../web/idiomas/ca.js';
import es from '../../web/idiomas/es.js';
import { registrarDiccionario } from '../../web/scripts/textos.js';
import { entradaConSri } from '../ayudas/web-construida.ts';
import { abrirEtapas, Pieza } from './etapas-doble.ts';

const WEB = new URL('../../web/', import.meta.url);
const PAGINA = readFileSync(new URL('que-es-faro.html', WEB), 'utf8');
const POR_DENTRO = readFileSync(new URL('faro-por-dentro.html', WEB), 'utf8');
const ETAPAS = new URL('../../web/scripts/etapas.js', import.meta.url);
// El panel de páginas (scripts/etapas-paginas.js) carga sitio.js, que arranca la cabecera del sitio: fuera de esta prueba.
const SITIO = new URL('../../web/scripts/sitio.js', import.meta.url);
const hooks = registerHooks({
  load(url, contexto, siguiente) {
    if (url === SITIO.href) {
      return { format: 'module', source: '', shortCircuit: true };
    }
    return siguiente(url, contexto);
  },
});
after(() => hooks.deregister());
/** Las pestañas: su id, la clave de su nombre y su nombre en castellano y en catalán. */
const PESTANAS = [
  ['que-es', 'que-es-faro.etapa.1', 'Qué es Faro', 'Què és Faro'],
  ['para-quien', 'que-es-faro.etapa.2', 'Para quién es', 'Per a qui és'],
  ['que-te-llevas', 'que-es-faro.etapa.llevas', 'Qué te llevas', 'Què t’emportes'],
  ['como-funciona', 'que-es-faro.etapa.4', 'Cómo funciona', 'Com funciona'],
  ['que-hace-la-ia', 'que-es-faro.etapa.5', 'Qué hace la IA', 'Què fa la IA'],
  ['tus-datos', 'que-es-faro.etapa.6', 'Privacidad', 'Privadesa'],
  ['tu-control', 'que-es-faro.etapa.control', 'Tu control', 'El teu control'],
] as const;
/** Los fragmentos que se enlazaban antes de esta versión y siguen aquí, con la pestaña que abren ahora. */
const FRAGMENTOS_ANTIGUOS = [
  ['#que-es', 'que-es'],
  ['#como-funciona', 'como-funciona'],
  ['#tus-datos', 'tus-datos'],
] as const;
/** Los fragmentos técnicos de antes: están en «Faro por dentro», adonde los lleva scripts/que-es-faro.js. */
const FRAGMENTOS_POR_DENTRO = ['resultados', 'estado', 't-estado', 'ref-3', 'fuentes', 'conectividad'];
/** Expresiones que no deben aparecer como promesas en la web pública. */
const RETIRADO = [
  /Qué funciona y qué falta/,
  /Què funciona i què falta/,
  />\s*(?:Todavía no|Encara no)\s*</,
  /código abierto/i,
  /codi obert/i,
];
/** La extensión de la página, en palabras de <main>: de 1.200 a 1.600 de lectura, más pestañas, controles y referencias. */
const REFERENCIAS = 5;
const MINIMO_TEXTOS = 15;
const PALABRAS = { minimo: 250, maximo: 950 } as const;
const posicion = (id: string) => PESTANAS.findIndex(([otro]) => otro === id);

registrarDiccionario('es', es);
registrarDiccionario('ca', ca);

let instancia = 0;
const cargar = () => import(`${ETAPAS.href}?faro=${++instancia}`);
type Pagina = ReturnType<typeof abrirEtapas>;
/** La posición de la pestaña visible, comprobando que hay una sola. */
function actual({ etapas }: Pagina): number {
  const visibles = etapas.flatMap((etapa, indice) => (etapa.classList.contains('etapa--actual') ? [indice] : []));
  assert.equal(visibles.length, 1);
  return visibles[0] ?? -1;
}

test('siete pestañas en orden, con su nombre en castellano y en catalán y sus propias líneas de estado', (t) => {
  const { etapas, enlaces, contenedor, raiz } = abrirEtapas(t, PAGINA);
  assert.deepEqual(
    etapas.map((etapa) => etapa.id),
    PESTANAS.map(([id]) => id),
  );
  assert.deepEqual(
    enlaces.map((enlace) => [enlace.getAttribute('href'), enlace.querySelector('.etapas-nombre')?.dataset.texto]),
    PESTANAS.map(([id, clave]) => [`#${id}`, clave]),
  );
  for (const [, clave, nombreEs, nombreCa] of PESTANAS) {
    assert.equal(es[clave], nombreEs);
    assert.equal(ca[clave], nombreCa);
  }
  for (const atributo of ['data-etapas-clave-paso', 'data-etapas-clave-rotulo']) {
    const clave = contenedor.getAttribute(atributo) ?? '';
    assert.ok(es[clave] && ca[clave], atributo);
  }
  for (const etapa of etapas) {
    assert.ok(etapa.querySelector('h2'), `#${etapa.id} empieza por su título`);
  }
  const cabecera = raiz.querySelector('.seccion-cabecera') as Pieza;
  assert.ok(!contenedor.contains(cabecera), 'la cabecera queda fuera de las pestañas');
  assert.equal(cabecera.querySelector('h1')?.dataset.texto, 'comun.titulo.faro');
  assert.equal(cabecera.querySelector('.entradilla')?.dataset.texto, 'que-es-faro.intro');
  assert.match(PAGINA, /<link rel="stylesheet" href="estilos\/etapas\.css" \/>/);
  assert.match(PAGINA, /<link rel="stylesheet" href="estilos\/que-es-faro\.css" \/>/);
  assert.match(PAGINA, /<script\s+type="module"\s+src="scripts\/etapas\.js"\s*><\/script>/);
  assert.ok(entradaConSri('que-es-faro.html'));
});

test('los fragmentos antiguos siguen existiendo, una sola vez: aquí o en «Faro por dentro», adonde los lleva el guion', (t) => {
  const { raiz, porId } = abrirEtapas(t, PAGINA);
  const ids = (raiz.querySelectorAll('[id]') as Pieza[]).map((pieza) => pieza.id);
  assert.equal(new Set(ids).size, ids.length, 'sin ids repetidos');
  for (const [fragmento, pestana] of FRAGMENTOS_ANTIGUOS) {
    const destino = porId(fragmento.slice(1));
    assert.ok(destino, fragmento);
    assert.ok(porId(pestana).contains(destino), `${fragmento} está en #${pestana}`);
  }
  for (const id of FRAGMENTOS_POR_DENTRO) {
    assert.ok(!ids.includes(id), `#${id} ya no está aquí`);
    assert.equal(POR_DENTRO.match(new RegExp(`\\sid="${id}"`, 'gu'))?.length, 1, `#${id} está en «Faro por dentro»`);
  }
  assert.match(PAGINA, /<script\s+type="module"\s+src="scripts\/que-es-faro\.js"\s*><\/script>/);
  const guion = readFileSync(new URL('scripts/que-es-faro.js', WEB), 'utf8');
  assert.match(guion, /const POR_DENTRO = 'faro-por-dentro\.html';/);
  assert.match(guion, /if \(marca && !document\.getElementById\(marca\)\) \{\s*location\.replace\(`\$\{POR_DENTRO\}#/);
  const citas = (raiz.querySelectorAll('[data-etapa] sup a') as Pieza[]).map((cita) => cita.getAttribute('href'));
  assert.deepEqual(citas, []);
});

test('las referencias de la página, en «Faro por dentro», dentro de la parte de las fuentes', (t) => {
  const { porId } = abrirEtapas(t, POR_DENTRO);
  for (let indice = 1; indice <= REFERENCIAS; indice++) {
    const referencia = porId(`ref-${indice}`);
    assert.equal(referencia.tagName, 'LI');
    assert.equal(referencia.dataset.texto, `que-es-faro.referencia.${indice}`);
    assert.ok(porId('fuentes').contains(referencia));
  }
});

test('los controles llevan a la pestaña siguiente y a la anterior; la última solo vuelve atrás', (t) => {
  const { etapas } = abrirEtapas(t, PAGINA);
  const ultima = etapas.length - 1;
  for (const [indice, etapa] of etapas.entries()) {
    const enlaces = etapa.querySelector('[data-etapas-controles]')?.querySelectorAll('a') ?? [];
    const siguiente = enlaces.find((enlace) => enlace.classList.contains('etapas-siguiente'));
    const anterior = enlaces.find((enlace) => enlace.classList.contains('etapas-anterior'));
    if (indice < ultima) {
      assert.equal(siguiente?.getAttribute('href'), `#${PESTANAS[indice + 1]?.[0]}`);
      assert.equal(siguiente?.querySelector('.etapas-siguiente-nombre')?.dataset.texto, PESTANAS[indice + 1]?.[1]);
      assert.deepEqual(
        siguiente?.querySelector('.etapas-siguiente-rotulo')?.children.map((cifra) => cifra.textContent),
        [String(indice + 2), String(etapas.length)],
      );
    } else {
      assert.equal(siguiente, undefined, 'la última no tiene siguiente');
    }
    assert.equal(anterior?.getAttribute('href'), indice > 0 ? `#${PESTANAS[indice - 1]?.[0]}` : undefined);
    if (indice > 0) {
      assert.equal(anterior?.querySelectorAll('[data-texto]').at(-1)?.dataset.texto, PESTANAS[indice - 1]?.[1]);
    }
  }
});

test('cada fragmento, nuevo o antiguo, abre su pestaña y lleva a su destino', async (t) => {
  const pagina = abrirEtapas(t, PAGINA);
  await cargar();
  assert.equal(actual(pagina), 0, 'sin fragmento, la primera');
  assert.deepEqual(Pieza.desplazadas, []);
  for (const [fragmento, pestana] of [
    ...FRAGMENTOS_ANTIGUOS,
    ...PESTANAS.map(([id]) => [`#${id}`, id] as const),
    ...PESTANAS.map(([id]) => [`#t-${id}`, id] as const),
  ]) {
    const abierta = abrirEtapas(t, PAGINA, fragmento);
    await cargar();
    assert.equal(actual(abierta), posicion(pestana), fragmento);
    const destino = abierta.porId(fragmento.slice(1));
    const esperado = destino.hasAttribute('data-etapa') ? abierta.contenedor : destino;
    assert.deepEqual(Pieza.desplazadas, [esperado], fragmento);
  }
  // Un fragmento técnico de antes no está aquí: la primera pestaña, sin desplazar (el guion de la página lo lleva fuera).
  const tecnico = abrirEtapas(t, PAGINA, '#resultados');
  await cargar();
  assert.equal(actual(tecnico), 0);
  assert.deepEqual(Pieza.desplazadas, []);
});

test('el enlace a «Cómo funciona» abre la cuarta pestaña desde su principio', async (t) => {
  const pagina = abrirEtapas(t, PAGINA);
  await cargar();
  pagina.navegar('#como-funciona');
  assert.equal(actual(pagina), posicion('como-funciona'));
  assert.equal(Pieza.enfocado?.pieza, pagina.porId('como-funciona').querySelector('h2'));
});

test('el HTML dice lo mismo que el diccionario castellano, y el catalán tiene cada texto con sus marcadores', (t) => {
  const { raiz } = abrirEtapas(t, PAGINA);
  const normal = (texto: string) => texto.replace(/\s+/g, ' ').trim();
  const conTexto = (raiz.querySelectorAll('[data-texto]') as Pieza[]).filter((pieza) =>
    String(pieza.dataset.texto).startsWith('que-es-faro.'),
  );
  assert.ok(conTexto.length > MINIMO_TEXTOS);
  for (const pieza of conTexto) {
    const clave = String(pieza.dataset.texto);
    const original = es[clave];
    assert.ok(original && ca[clave], clave);
    const esperado = original.replace(/\{(\d)\}/g, (_, n) => pieza.children[Number(n)]?.textContent ?? '');
    assert.equal(normal(pieza.textContent), normal(esperado), clave);
    assert.deepEqual(ca[clave].match(/\{\d\}/g), original.match(/\{\d\}/g), clave);
  }
});

test('la página cuenta lo que hace con una extensión de lectura, sin promesas ni la lista de carencias', (t) => {
  const { raiz } = abrirEtapas(t, PAGINA);
  const principal = raiz.querySelector('main') as Pieza;
  const texto = principal.textContent.replace(/\s+/g, ' ');
  const palabras = texto.split(/\s+/).filter((palabra) => /[\p{L}\d]/u.test(palabra)).length;
  assert.ok(
    palabras >= PALABRAS.minimo && palabras <= PALABRAS.maximo,
    `${palabras} palabras, con navegación y referencias`,
  );
  for (const prohibida of [/mejorar[áa] tu empleabilidad/i, /garantiza/i, /riesgo (?:bajo|m[ií]nimo)/i]) {
    assert.doesNotMatch(texto, prohibida);
  }
  assert.match(texto, /No predice tu futuro/);
  assert.match(texto, /No evalúa ni puntúa tu trabajo/);
});

test('ni la web pública ni sus diccionarios llevan «Qué funciona y qué falta», «Todavía no» ni la promesa de código abierto', () => {
  const paginas = readdirSync(WEB).filter((archivo) => archivo.endsWith('.html'));
  assert.ok(paginas.includes('que-es-faro.html'));
  for (const archivo of paginas) {
    const html = readFileSync(new URL(archivo, WEB), 'utf8');
    for (const patron of RETIRADO) {
      assert.doesNotMatch(html, patron, archivo);
    }
  }
  for (const [lengua, diccionario] of [
    ['es', es],
    ['ca', ca],
  ] as const) {
    const textos = Object.values(diccionario).join('\n');
    for (const patron of RETIRADO) {
      assert.doesNotMatch(textos, patron, lengua);
    }
    assert.ok(!Object.keys(diccionario).some((clave) => clave.startsWith('como-funciona.estado.')), lengua);
  }
});
