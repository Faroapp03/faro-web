// Página de créditos: estructura, orden por categoría y organismo, fragmentos enlazados desde el resto de la web y
// textos en castellano y catalán.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { type DefaultTreeAdapterTypes, parse } from 'parse5';
import { sinComentariosHtml } from '../../herramientas/web/etiquetas.ts';
import { comprobarPagina } from '../../herramientas/web/paginas.ts';
import ca from '../../web/idiomas/ca.js';
import es from '../../web/idiomas/es.js';

type Elemento = DefaultTreeAdapterTypes.Element;
type Nodo = DefaultTreeAdapterTypes.ChildNode | DefaultTreeAdapterTypes.Document;

const WEB = new URL('../../web/', import.meta.url);
const HTML = readFileSync(new URL('creditos.html', WEB), 'utf8');
/** El guion de las páginas de cada sección (scripts/creditos.js): escribe sus propios rótulos. */
const GUION = readFileSync(new URL('scripts/creditos.js', WEB), 'utf8');
const documento = parse(HTML);

function* recorrer(nodo: Nodo): Generator<Elemento> {
  if ('tagName' in nodo) {
    yield nodo;
  }
  for (const hijo of 'childNodes' in nodo ? nodo.childNodes : []) {
    yield* recorrer(hijo);
  }
}
const todos = (raiz: Nodo, prueba: (e: Elemento) => boolean) => [...recorrer(raiz)].filter(prueba);
const atributo = (e: Elemento, nombre: string) => e.attrs.find((a) => a.name === nombre)?.value;
const tieneClase = (e: Elemento, clase: string) => (atributo(e, 'class') ?? '').split(/\s+/).includes(clase);
const hijos = (e: Elemento) => e.childNodes.filter((n): n is Elemento => 'tagName' in n);

/** Texto de un elemento en un idioma: aplica data-texto y sus plantillas {0}, {1}… como scripts/idioma.js. */
function texto(nodo: DefaultTreeAdapterTypes.ChildNode, dic: Record<string, string>): string {
  if (nodo.nodeName === '#text') {
    return (nodo as DefaultTreeAdapterTypes.TextNode).value;
  }
  if (!('tagName' in nodo)) {
    return '';
  }
  const clave = atributo(nodo, 'data-texto');
  const valor = clave ? dic[clave] : undefined;
  if (valor !== undefined) {
    const propios = hijos(nodo);
    return propios.length ? valor.replace(/\{(\d+)\}/g, (_, i) => texto(propios[Number(i)] as Elemento, dic)) : valor;
  }
  return nodo.childNodes.map((h) => texto(h, dic)).join('');
}
const limpio = (e: Elemento, dic: Record<string, string> = es) => texto(e, dic).replace(/\s+/g, ' ').trim();

const categorias = todos(documento, (e) => e.tagName === 'section' && tieneClase(e, 'creditos-categoria'));
const fichas = (raiz: Elemento) => todos(raiz, (e) => e.tagName === 'li' && tieneClase(e, 'credito'));
/** Créditos de la página, incluida la atribución del modelo del que derivan los vectores. */
const TOTAL_DE_CREDITOS = 80;
/** Fragmentos de créditos que enlazan, como mínimo, el informe y las demás páginas. */
const MINIMO_DE_FRAGMENTOS_ENLAZADOS = 12;
/** Anclas públicas de fuentes citadas por la presentación anterior; sus enlaces conservan destino. */
const ANCLAS_DE_FUENTES = [
  'idescat-censo-anual',
  'ine-censo-2021',
  'ine-censo-2021-api',
  'ine-ees-2022',
  'ine-tich-2025',
  'observatori-treball',
  'cambra',
  'sepe-especialidades',
  'soc-cursos',
  'consorci-cursos',
];
/**
 * El orden fijado de los organismos de «Datos oficiales y estadísticas» (antes de «Otros países»): primero el ODEE y la
 * Cambra, cuya tabla usa el informe; después, los demás tal como se publicaron.
 */
const ORDEN_DE_ESTADISTICAS = [
  'ODEE · Cambra de Comerç de Barcelona',
  'Comisión Europea',
  'Eurostat',
  'Generalitat de Catalunya',
  'Idescat',
  'INE',
  'OIT',
  'Cedefop',
  'PwC · Lightcast',
  'OSWorld',
];
/** El orden fijado de las obras del INE en esa categoría: la EPA y la EAES 2024, al final. */
const OBRAS_DEL_INE = [
  'Censo 2021, por edad y estudios',
  'Censo de Población 2021',
  'Encuesta de Estructura Salarial 2022',
  'Encuesta sobre Equipamiento y Uso de Tecnologías de Información y Comunicación en los Hogares (TIC-H) 2025 y 2026',
  'Encuesta de Población Activa (EPA)',
  'Encuesta Anual de Estructura Salarial (EAES) 2024',
];
const alfabetico = (nombres: string[]) =>
  [...nombres].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
/** La última entrada del índice, tras las categorías: los textos de las licencias. */
const FINAL = '#c-licencias';
const ids = new Set(todos(documento, (e) => Boolean(atributo(e, 'id'))).map((e) => atributo(e, 'id')));

test('créditos: estructura básica, un h1, ids únicos y referencias accesibles válidas', () => {
  assert.deepEqual(comprobarPagina('creditos.html', sinComentariosHtml(HTML)), []);
});

test('créditos: cada clave de la página tiene texto en castellano y en catalán, con los mismos marcadores', () => {
  assert.match(HTML, /<script type="module" src="scripts\/creditos\.js"><\/script>/);
  const delGuion = [...GUION.matchAll(/'(creditos\.[\w.-]+)'/g)].map(([, clave]) => clave as string);
  assert.ok(delGuion.length > 0, 'el guion escribe los rótulos de las páginas');
  const claves = new Set([
    ...[...HTML.matchAll(/data-texto(?:-[a-z-]+)?="([^"]+)"/g)].map(([, clave]) => clave as string),
    ...delGuion,
  ]);
  const marcas = (t: string) => [...t.matchAll(/\{\w+\}/g)].map(([m]) => m).sort();
  for (const clave of claves) {
    assert.ok(es[clave]?.trim(), `ES ${clave}`);
    assert.ok(ca[clave]?.trim(), `CA ${clave}`);
    assert.deepEqual(marcas(es[clave] ?? ''), marcas(ca[clave] ?? ''), clave);
  }
  // Ninguna clave de créditos queda en los diccionarios sin usarse en la página o en su guion.
  const sobrantes = Object.keys(es).filter((k) => k.startsWith('creditos.') && !claves.has(k));
  assert.deepEqual(sobrantes, []);
});

test('créditos: categorías en su orden y el índice lleva a cada una con su nombre, y al final a las licencias', () => {
  assert.deepEqual(
    categorias.map((c) => atributo(c, 'aria-labelledby')),
    ['t-estadisticas', 't-clasificaciones', 't-normativa', 't-formacion', 't-mapas', 't-imagenes', 't-software'],
  );
  for (const categoria of categorias) {
    assert.ok(fichas(categoria).length > 0, atributo(categoria, 'id') ?? '');
  }
  // «Otros países» sigue como parte de los datos oficiales, con su ancla de siempre.
  const otros = todos(documento, (e) => atributo(e, 'id') === 't-otros-paises')[0] as Elemento;
  assert.ok(otros && tieneClase(otros, 'creditos-parte'));
  assert.ok(todos(categorias[0] as Elemento, (e) => e === otros).length === 1, 't-otros-paises, en t-estadisticas');
  const indice = todos(documento, (e) => e.tagName === 'nav' && tieneClase(e, 'creditos-indice'))[0] as Elemento;
  const enlaces = todos(indice, (e) => e.tagName === 'a');
  assert.deepEqual(
    enlaces.map((a) => atributo(a, 'href')),
    [...categorias.map((c) => `#${atributo(c, 'id')}`), FINAL],
  );
  for (const [posicion, categoria] of categorias.entries()) {
    const titulo = hijos(categoria).find((e) => e.tagName === 'h2') as Elemento;
    const nombre = todos(enlaces[posicion] as Elemento, (e) => tieneClase(e, 'etapas-nombre'))[0] as Elemento;
    assert.equal(atributo(nombre, 'data-texto'), atributo(titulo, 'data-texto'), atributo(categoria, 'id') ?? '');
  }
});

/**
 * Los organismos de una categoría, por partes: una parte nueva empieza en su cabecera («Otros países») o en un bloque
 * con título de categoría («Tipografías», dentro de Imágenes), que no es un organismo.
 */
function organismosPorPartes(categoria: Elemento): string[][] {
  const partes: string[][] = [[]];
  for (const hijo of hijos(categoria)) {
    const titulo = hijos(hijo).find((e) => e.tagName === 'h3');
    if (hijo.tagName === 'h3' && tieneClase(hijo, 'creditos-parte')) {
      partes.push([]);
    } else if (tieneClase(hijo, 'credito-grupo') && titulo) {
      if (atributo(titulo, 'data-texto')?.startsWith('creditos.categoria.')) {
        partes.push([]);
      } else {
        partes.at(-1)?.push(limpio(titulo));
      }
    }
  }
  return partes;
}

/** Las fichas de cada organismo, en orden alfabético por obra; las del INE en los datos oficiales, en su orden fijado. */
function comprobarObras(categoria: Elemento, seccion: string): void {
  for (const lista of todos(categoria, (e) => e.tagName === 'ul' && tieneClase(e, 'credito-lista'))) {
    const obras = hijos(lista).map((li) => limpio(todos(li, (e) => tieneClase(e, 'credito-titulo'))[0] as Elemento));
    const titulo = hijos(lista.parentNode as Elemento).find((e) => e.tagName === 'h3');
    const delIne = seccion === 't-estadisticas' && titulo !== undefined && limpio(titulo) === 'INE';
    assert.deepEqual(obras, delIne ? OBRAS_DEL_INE : alfabetico(obras), obras.join(' | '));
  }
}

test('créditos: cada organismo es un solo grupo; en orden alfabético, salvo el orden fijado de los datos oficiales', () => {
  for (const categoria of categorias) {
    const seccion = atributo(categoria, 'aria-labelledby') ?? '';
    const partes = organismosPorPartes(categoria);
    const nombres = partes.flat();
    assert.equal(new Set(nombres).size, nombres.length, `${seccion}: ${nombres.join(', ')}`);
    for (const [posicion, parte] of partes.entries()) {
      const fijado = seccion === 't-estadisticas' && posicion === 0;
      assert.deepEqual(parte, fijado ? ORDEN_DE_ESTADISTICAS : alfabetico(parte), seccion);
    }
    comprobarObras(categoria, seccion);
  }
});

test('créditos: las colaboraciones van dentro del grupo de su organismo principal', () => {
  const subgrupos = todos(documento, (e) => e.tagName === 'h4' && tieneClase(e, 'credito-subgrupo'));
  assert.deepEqual(
    subgrupos.map((h4) => limpio(h4)),
    ['OIT en colaboración con NASK', 'INE en colaboración con la OIT'],
  );
  for (const h4 of subgrupos) {
    const grupo = h4.parentNode as Elemento;
    const principal = limpio(hijos(grupo).find((e) => e.tagName === 'h3') as Elemento);
    assert.ok(limpio(h4).startsWith(`${principal} `), limpio(h4));
  }
});

test('créditos: cada ficha tiene la misma forma y sus enlaces externos avisan de la pestaña nueva', () => {
  const todas = fichas(documento as unknown as Elemento);
  assert.equal(todas.length, TOTAL_DE_CREDITOS);
  for (const li of todas) {
    const id = atributo(li, 'id') ?? '';
    assert.match(id, /^f-[a-z0-9-]+$/);
    const titulo = todos(li, (e) => tieneClase(e, 'credito-titulo'))[0];
    assert.ok(titulo && atributo(titulo, 'id') === `o-${id}`, id);
    const etiquetas = todos(li, (e) => e.tagName === 'dt').map((dt) => atributo(dt, 'data-texto'));
    assert.ok(etiquetas.includes('creditos.campo.uso') || etiquetas.includes('creditos.campo.papel'), id);
    if (!etiquetas.includes('creditos.campo.papel')) {
      assert.ok(etiquetas.includes('creditos.campo.licencia') || etiquetas.includes('creditos.campo.autoria'), id);
    }
  }
  for (const a of todos(documento, (e) => e.tagName === 'a' && /^https?:/.test(atributo(e, 'href') ?? ''))) {
    const href = atributo(a, 'href') ?? '';
    assert.equal(atributo(a, 'target'), '_blank', href);
    assert.equal(atributo(a, 'rel'), 'noopener noreferrer', href);
    assert.ok((atributo(a, 'aria-describedby') ?? '').split(' ').includes('abre-en-otra-pestana'), href);
  }
});

test('créditos: existen todos los fragmentos a los que enlaza la web, también los antiguos', () => {
  const enlazados = new Set(ANCLAS_DE_FUENTES.map((ficha) => `f-${ficha}`));
  for (const archivo of readdirSync(WEB, { recursive: true, encoding: 'utf8' })) {
    if (!/\.(html|js|md)$/.test(archivo) || archivo.startsWith('terceros') || archivo === 'creditos.html') {
      continue;
    }
    const contenido = readFileSync(new URL(archivo, WEB), 'utf8');
    for (const [, fragmento] of contenido.matchAll(/(?<![-\w])creditos\.html#([\w-]+)/g)) {
      enlazados.add(fragmento as string);
    }
  }
  // También se comprueban los enlaces escritos por los presentadores actuales.
  const presentacion = new URL('../../src/presentacion/', import.meta.url);
  for (const archivo of readdirSync(presentacion, { recursive: true, encoding: 'utf8' })) {
    if (!archivo.endsWith('.ts')) {
      continue;
    }
    const fuente = readFileSync(new URL(archivo, presentacion), 'utf8');
    for (const [, fragmento] of fuente.matchAll(/(?<![-\w])creditos\.html#([\w-]+)/g)) {
      enlazados.add(fragmento as string);
    }
  }
  assert.ok(enlazados.size >= MINIMO_DE_FRAGMENTOS_ENLAZADOS, [...enlazados].join(' '));
  for (const fragmento of [
    ...enlazados,
    't-fuentes',
    't-guia',
    't-datos-globales',
    't-formacion',
    't-imagenes',
    't-software',
  ]) {
    assert.ok(ids.has(fragmento), fragmento);
  }
});

test('créditos: sin fórmulas de patrocinio ni de premio, y la tabla del ODEE con su cita en los dos idiomas', () => {
  for (const dic of [es, ca]) {
    const pagina = limpio(documento.childNodes.find((n) => 'tagName' in n) as Elemento, dic);
    assert.doesNotMatch(pagina, /patrocin|ganador|guanyador|premiad/i);
  }
  const cambra = todos(documento, (e) => atributo(e, 'id') === 'f-cambra')[0] as Elemento;
  assert.ok(cambra, 'la ficha de la tabla del ODEE y la Cambra');
  assert.match(limpio(cambra, es), /Fuente de los datos: ODEE y Cambra de Comerç de Barcelona\./);
  assert.match(limpio(cambra, ca), /Font de les dades: ODEE i Cambra de Comerç de Barcelona\./);
});
