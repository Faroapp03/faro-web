/** «Firma de la web»: la vigencia con sus bordes, la petición del archivo y lo que el panel pinta en ES y en CA. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { type TestContext, test } from 'node:test';
import {
  DIAS_DE_ALARMA,
  DIAS_DE_AVISO,
  ESTADOS_FIRMA_WEB,
  type EstadoFirmaWeb,
  type VigenciaFirmaWeb,
  vigenciaDeFirma,
  vigenciaDeRespuesta,
} from '../../web/administracion/firma-web.js';
import {
  consultarFirmaWeb,
  iniciarFirmaWeb,
  mostrarFirmaWeb,
  presentarFirmaWeb,
  RUTA_FIRMA_WEB,
  TONO_DE_FIRMA_WEB,
} from '../../web/administracion/vista-firma-web.js';
import ca from '../../web/idiomas/ca.js';
import es from '../../web/idiomas/es.js';
import { navegador } from '../web-controles/ayudas.js';
import { avanzar, Elemento } from '../web-informe-lectura/dom-doble.ts';
import { activarIdiomaPanel } from './idiomas.ts';
import { prepararPanel } from './panel-dom.ts';
import { fijarReloj } from './reloj-fijo.ts';

const AHORA_ISO = '2026-11-29T12:00:00Z';
const AHORA = Date.parse(AHORA_ISO);
const DIA_MS = 86_400_000;
const MEDIO_DIA_MS = 43_200_000;
const LEJOS = '2099-01-01T00:00:00Z';
// Los dos umbrales, escritos aquí aparte de los del módulo, y los plazos de los casos.
const AVISO = 30;
const ALARMA = 7;
const UN_ANIO = 365;
const HOLGADOS = 200;
const TRES_MESES = 90;
const MES_Y_MEDIO = 45;
const EN_AVISO = 20;
const EN_ALARMA = 5;
const TRES_DIAS = 3;
const HACE_DOS_DIAS = -2;
const HACE_TRES_DIAS = -3;
const HACE_MAS_DE_UN_ANIO = -400;
const NO_ENCONTRADO = 404;
const PROHIBIDO = 403;
const ERROR_DEL_SERVIDOR = 500;
const SIN_FIRMA = { estado: 'sin-firma', dias: null, caduca: null };
const ILEGIBLE = { estado: 'ilegible', dias: null, caduca: null };
const QUE_HACER_ES =
  'Qué hacer: Renueva la clave diaria con la raíz, sin conexión, y vuelve a publicar la web. Los pasos están en «Rotación anual de la clave diaria», en docs/firmas.md.';
const QUE_HACER_CA =
  'Què cal fer: Renova la clau diària amb l’arrel, sense connexió, i torna a publicar el web. Els passos són a «Rotación anual de la clave diaria», a docs/firmas.md.';

/** La fecha que cae `dias` días después de AHORA, movida `ms` milisegundos. */
const enDias = (dias: number, ms = 0) => new Date(AHORA + dias * DIA_MS + ms).toISOString();
const base64 = (texto: string) => Buffer.from(texto, 'utf8').toString('base64');
const sobre = (tipo: string, contenido: unknown) => ({
  tipo,
  contenido: base64(JSON.stringify(contenido)),
  firmas: [],
});
/** El archivo de firmas como lo publica la construcción, con la caducidad de cada sobre. */
function firmas(caducaCertificado: unknown, caducaDeclaracion: unknown) {
  const desde = new Date(AHORA).toISOString();
  return {
    formato: 1,
    certificado: sobre('application/vnd.faro.clave-diaria+json', {
      formato: 1,
      claves: [],
      valida_desde: desde,
      caduca: caducaCertificado,
    }),
    declaracion: sobre('application/vnd.faro.manifiesto-del-dispositivo+json', {
      formato: 1,
      paquete: 'paquete-de-prueba',
      manifiesto: {},
      firmada: desde,
      caduca: caducaDeclaracion,
    }),
  };
}
const leida = (documento: unknown) => vigenciaDeRespuesta({ ok: true, cuerpo: JSON.stringify(documento) }, AHORA);
const responder = (cuerpo: string, status = 200) => (async () => new Response(cuerpo, { status })) as typeof fetch;
/** Un documento de prueba con lo que usan la marca de estado y la vista: crear nodos, buscarlos y oír eventos. */
function dom(t: TestContext) {
  const destino = new Elemento('div');
  const documento = Object.assign(new EventTarget(), {
    createElement: (etiqueta: string) => new Elemento(etiqueta),
    createElementNS: (_espacio: string, etiqueta: string) => new Elemento(etiqueta),
    getElementById: (id: string) => (id === 'estado-firma-web' ? destino : null),
  });
  navegador(t, { document: documento });
  t.after(() => activarIdiomaPanel());
  return { destino, documento };
}

test('los estados son una lista cerrada y los umbrales son 30 y 7 días', () => {
  assert.deepEqual([...ESTADOS_FIRMA_WEB], ['sin-firma', 'vigente', 'aviso', 'alarma', 'caducada', 'ilegible']);
  assert.ok(Object.isFrozen(ESTADOS_FIRMA_WEB));
  assert.equal(DIAS_DE_AVISO, AVISO);
  assert.equal(DIAS_DE_ALARMA, ALARMA);
  assert.deepEqual(Object.keys(TONO_DE_FIRMA_WEB).sort(), [...ESTADOS_FIRMA_WEB].sort());
});

test('los días enteros que quedan dan el estado, con los bordes exactos de 30, 7 y 0 días', () => {
  const casos: [number, EstadoFirmaWeb][] = [
    [UN_ANIO, 'vigente'],
    [AVISO + 1, 'vigente'],
    [AVISO, 'aviso'],
    [ALARMA + 1, 'aviso'],
    [ALARMA, 'alarma'],
    [1, 'alarma'],
    [0, 'caducada'],
    [-1, 'caducada'],
    [HACE_MAS_DE_UN_ANIO, 'caducada'],
  ];
  for (const [dias, estado] of casos) {
    const caduca = enDias(dias);
    assert.deepEqual(vigenciaDeFirma(firmas(caduca, LEJOS), AHORA), { estado, dias, caduca }, `${dias} días`);
  }
});

test('los días se cuentan enteros y hacia abajo: un día empezado no cuenta', () => {
  const casos: [number, number, EstadoFirmaWeb][] = [
    [AVISO + 1, AVISO, 'aviso'],
    [ALARMA + 1, ALARMA, 'alarma'],
    [1, 0, 'caducada'],
    [0, -1, 'caducada'],
  ];
  for (const [hasta, dias, estado] of casos) {
    // Un milisegundo antes de cumplirse el día.
    const caduca = enDias(hasta, -1);
    assert.deepEqual(
      vigenciaDeFirma(firmas(caduca, LEJOS), AHORA),
      { estado, dias, caduca },
      `${hasta} días menos 1 ms`,
    );
  }
  const conHoras = enDias(AVISO, MEDIO_DIA_MS);
  assert.deepEqual(vigenciaDeFirma(firmas(conHoras, LEJOS), AHORA), { estado: 'aviso', dias: AVISO, caduca: conHoras });
});

test('la web deja de valer en la más próxima de las dos caducidades, sea la del certificado o la de la declaración', () => {
  assert.deepEqual(vigenciaDeFirma(firmas(enDias(EN_ALARMA), enDias(HOLGADOS)), AHORA), {
    estado: 'alarma',
    dias: EN_ALARMA,
    caduca: enDias(EN_ALARMA),
  });
  assert.deepEqual(vigenciaDeFirma(firmas(enDias(HOLGADOS), enDias(EN_AVISO)), AHORA), {
    estado: 'aviso',
    dias: EN_AVISO,
    caduca: enDias(EN_AVISO),
  });
  assert.deepEqual(vigenciaDeFirma(firmas(enDias(HOLGADOS), enDias(HACE_DOS_DIAS)), AHORA), {
    estado: 'caducada',
    dias: HACE_DOS_DIAS,
    caduca: enDias(HACE_DOS_DIAS),
  });
  // La fecha se devuelve como llega, sin reescribirla.
  assert.equal(vigenciaDeFirma(firmas('2027-11-29T12:00:00Z', LEJOS), AHORA).caduca, '2027-11-29T12:00:00Z');
});

test('una respuesta que no es 2xx dice que la web no lleva firmas, sin días ni fecha', async () => {
  const cuerpo = JSON.stringify(firmas(enDias(TRES_MESES), LEJOS));
  assert.deepEqual(vigenciaDeRespuesta({ ok: false, cuerpo }, AHORA), SIN_FIRMA);
  assert.deepEqual(vigenciaDeRespuesta({ ok: false, cuerpo: '' }, AHORA), SIN_FIRMA);
  for (const status of [NO_ENCONTRADO, PROHIBIDO, ERROR_DEL_SERVIDOR]) {
    assert.deepEqual(await consultarFirmaWeb(AHORA, responder(cuerpo, status)), SIN_FIRMA, String(status));
  }
});

test('el archivo se pide a la raíz de la web, sin caché, y sin respuesta no se afirma nada', async () => {
  const pedidos: unknown[][] = [];
  const cuerpo = JSON.stringify(firmas(enDias(TRES_MESES), enDias(MES_Y_MEDIO)));
  const pedir = (async (...pedido: unknown[]) => {
    pedidos.push(pedido);
    return new Response(cuerpo);
  }) as typeof fetch;
  assert.deepEqual(await consultarFirmaWeb(AHORA, pedir), {
    estado: 'vigente',
    dias: MES_Y_MEDIO,
    caduca: enDias(MES_Y_MEDIO),
  });
  assert.equal(RUTA_FIRMA_WEB, '/firmas/manifiesto.firma.json');
  assert.deepEqual(pedidos, [[RUTA_FIRMA_WEB, { cache: 'no-store' }]]);
  const sinRed = (async () => {
    throw new TypeError('sin red');
  }) as typeof fetch;
  assert.equal(await consultarFirmaWeb(AHORA, sinRed), null);
});

test('un archivo que llega pero no se puede leer es ilegible y no inventa días', async () => {
  const bueno = firmas(enDias(TRES_MESES), enDias(MES_Y_MEDIO));
  assert.equal(leida(bueno).estado, 'vigente');
  const conContenido = (contenido: unknown) => ({ ...bueno, certificado: { ...bueno.certificado, contenido } });
  const rotos: [string, string][] = [
    ['no es JSON', '<!doctype html><title>Faro</title>'],
    ['JSON cortado', JSON.stringify(bueno).slice(0, -DIAS_DE_AVISO)],
    ['cuerpo vacío', ''],
    ['no es un objeto', 'null'],
    ['es una lista', '[]'],
    ['otro formato del archivo', JSON.stringify({ ...bueno, formato: 2 })],
    ['sin certificado', JSON.stringify({ formato: 1, declaracion: bueno.declaracion })],
    ['sin declaración', JSON.stringify({ formato: 1, certificado: bueno.certificado })],
    ['base64 roto', JSON.stringify(conContenido('¡esto no es base64!'))],
    ['base64 de longitud imposible', JSON.stringify(conContenido(`${bueno.certificado.contenido}A`))],
    ['base64 vacío', JSON.stringify(conContenido(''))],
    // atob pasaría por alto los espacios; el base64 estándar que comprueban los dispositivos no los admite.
    ['base64 con espacios', JSON.stringify(conContenido(`    ${bueno.certificado.contenido}`))],
    ['base64 que no lleva JSON', JSON.stringify(conContenido(base64('caduca: nunca')))],
    ['contenido que no es texto', JSON.stringify(conContenido({ caduca: enDias(TRES_MESES) }))],
    ['contenido de otro formato', JSON.stringify(conContenido(base64(JSON.stringify({ formato: 2, caduca: LEJOS }))))],
    ['fecha que no es una fecha', JSON.stringify(firmas('pasado mañana', LEJOS))],
    ['fecha vacía', JSON.stringify(firmas(enDias(TRES_MESES), ''))],
    ['fecha en número', JSON.stringify(firmas(AHORA + DIA_MS, LEJOS))],
    ['fecha nula', JSON.stringify(firmas(null, LEJOS))],
    ['sin fecha', JSON.stringify(firmas(undefined, LEJOS))],
  ];
  for (const [motivo, cuerpo] of rotos) {
    assert.deepEqual(vigenciaDeRespuesta({ ok: true, cuerpo }, AHORA), ILEGIBLE, motivo);
  }
  assert.deepEqual(await consultarFirmaWeb(AHORA, responder('{"formato":1,')), ILEGIBLE);
  assert.deepEqual(vigenciaDeFirma(bueno, Number.NaN), ILEGIBLE, 'sin fecha del navegador no hay días');
});

test('los dos diccionarios traen todos los textos de todos los estados, con las mismas claves', (t) => {
  t.after(() => activarIdiomaPanel());
  const claves = (textos: Readonly<Record<string, string>>) =>
    Object.keys(textos)
      .filter((clave) => clave.startsWith('panel.firma.'))
      .sort();
  assert.deepEqual(claves(es), claves(ca));
  assert.ok(claves(es).length > ESTADOS_FIRMA_WEB.length);
  for (const estado of ESTADOS_FIRMA_WEB) {
    assert.ok(es[`panel.firma.estado.${estado}`]?.trim(), `es · ${estado}`);
    assert.ok(ca[`panel.firma.estado.${estado}`]?.trim(), `ca · ${estado}`);
  }
  const muestras: (VigenciaFirmaWeb | null)[] = [
    null,
    vigenciaDeRespuesta({ ok: false, cuerpo: '' }, AHORA),
    vigenciaDeRespuesta({ ok: true, cuerpo: '' }, AHORA),
    ...[UN_ANIO, AVISO, ALARMA, 1, 0, -1].map((dias) => leida(firmas(enDias(dias, MEDIO_DIA_MS), LEJOS))),
  ];
  assert.deepEqual(new Set(muestras.map((muestra) => muestra?.estado)), new Set([undefined, ...ESTADOS_FIRMA_WEB]));
  for (const idioma of ['es', 'ca'] as const) {
    activarIdiomaPanel(idioma);
    for (const muestra of muestras) {
      const { palabra, frases } = presentarFirmaWeb(muestra, AHORA);
      for (const frase of [palabra, ...frases]) {
        assert.ok(frase.trim(), `${idioma} · ${muestra?.estado}`);
        // Un texto que falta se queda en su clave y un valor que falta, en su marcador.
        assert.doesNotMatch(frase, /panel\.|\{\w+\}/u, `${idioma} · ${muestra?.estado}`);
      }
    }
  }
});

test('la guía que citan los textos existe y tiene el apartado que nombran', () => {
  const guia = readFileSync(new URL('../../docs/firmas.md', import.meta.url), 'utf8');
  assert.match(guia, /^## Rotación anual de la clave diaria$/mu);
  for (const textos of [es, ca]) {
    assert.match(
      textos['panel.firma.accion.renovar'] ?? '',
      /«Rotación anual de la clave diaria».* docs\/firmas\.md\.$/u,
    );
  }
});

test('cada estado dice los días que quedan, la fecha en hora de Cataluña y qué hacer, en castellano y en catalán', (t) => {
  t.after(() => activarIdiomaPanel());
  const vigente = leida(firmas('2027-11-29T12:00:00Z', LEJOS));
  const aviso = leida(firmas(enDias(EN_AVISO), LEJOS));
  const alarma = leida(firmas(LEJOS, enDias(1)));
  activarIdiomaPanel('es');
  assert.deepEqual(presentarFirmaWeb(vigente, AHORA), {
    tono: 'bien',
    palabra: 'Vigente',
    frases: ['Quedan 365 días. Caducidad de la firma de la web: 29/11/2027 13:00.'],
  });
  assert.deepEqual(presentarFirmaWeb(aviso, AHORA), {
    tono: 'atencion',
    palabra: 'Renovar pronto',
    frases: [
      'Quedan 20 días. Caducidad de la firma de la web: 19/12/2026 13:00.',
      'Cuando caduque, todos los dispositivos rechazarán la web.',
      QUE_HACER_ES,
    ],
  });
  assert.deepEqual(presentarFirmaWeb(alarma, AHORA), {
    tono: 'fallo',
    palabra: 'Renovar ya',
    frases: [
      'Queda 1 día. Caducidad de la firma de la web: 30/11/2026 13:00.',
      'Cuando caduque, todos los dispositivos rechazarán la web.',
      QUE_HACER_ES,
    ],
  });
  activarIdiomaPanel('ca');
  assert.deepEqual(presentarFirmaWeb(aviso, AHORA), {
    tono: 'atencion',
    palabra: 'Cal renovar aviat',
    frases: [
      'Queden 20 dies. Caducitat de la signatura del web: 19/12/2026 13:00.',
      'Quan caduqui, tots els dispositius rebutjaran el web.',
      QUE_HACER_CA,
    ],
  });
});

test('sin días enteros se distingue el último día de lo ya caducado, y lo que no se sabe no se da por bueno', (t) => {
  t.after(() => activarIdiomaPanel());
  activarIdiomaPanel('es');
  const ultimoDia = leida(firmas(enDias(0, MEDIO_DIA_MS), LEJOS));
  const caducada = leida(firmas(enDias(HACE_TRES_DIAS), LEJOS));
  assert.equal(ultimoDia.estado, 'caducada');
  assert.deepEqual(presentarFirmaWeb(ultimoDia, AHORA), {
    tono: 'fallo',
    palabra: 'Último día',
    frases: [
      'Queda menos de un día. Caducidad de la firma de la web: 30/11/2026 01:00.',
      'Cuando caduque, todos los dispositivos rechazarán la web.',
      QUE_HACER_ES,
    ],
  });
  assert.deepEqual(presentarFirmaWeb(caducada, AHORA), {
    tono: 'fallo',
    palabra: 'Caducada',
    frases: [
      'La firma de la web ha caducado. Caducidad: 26/11/2026 13:00.',
      'Todos los dispositivos rechazan ya la web.',
      QUE_HACER_ES,
    ],
  });
  assert.deepEqual(presentarFirmaWeb(leida({ formato: 1 }), AHORA), {
    tono: 'fallo',
    palabra: 'No se puede leer',
    frases: [
      'El archivo de firmas de la web ha llegado, pero no se puede leer, así que no se sabe cuándo caduca.',
      'Qué hacer: Avisa al equipo técnico.',
    ],
  });
  assert.deepEqual(presentarFirmaWeb(vigenciaDeRespuesta({ ok: false, cuerpo: '' }, AHORA), AHORA), {
    tono: 'nada',
    palabra: 'Sin firmas',
    frases: ['No hay archivo de firmas: esta web no lleva firmas y no tiene nada que caduque.'],
  });
  assert.deepEqual(presentarFirmaWeb(null, AHORA), {
    tono: 'nada',
    palabra: 'Sin comprobar',
    frases: ['No se ha podido pedir el archivo de firmas de la web. Vuelve a abrir el panel para comprobarlo.'],
  });
});

test('se pinta con el icono y la palabra del estado, nunca solo con color, en una región de estado de la página', (t) => {
  const { destino } = dom(t);
  activarIdiomaPanel('es');
  mostrarFirmaWeb(destino as unknown as HTMLElement, leida(firmas(enDias(EN_ALARMA), LEJOS)), AHORA);
  const [estado, ...frases] = destino.children;
  const marca = estado?.querySelector('.panel-estado');
  assert.ok(marca?.classList.contains('panel-estado--fallo'));
  assert.equal(marca?.querySelector('use')?.getAttribute('href'), '#panel-i-estado-fallo');
  assert.equal(marca?.querySelector('svg')?.getAttribute('aria-hidden'), 'true');
  assert.equal(marca?.querySelector('.panel-estado-palabra')?.textContent, 'Renovar ya');
  assert.deepEqual(
    frases.map((frase) => [frase.tagName, frase.textContent]),
    [
      ['P', 'Quedan 5 días. Caducidad de la firma de la web: 04/12/2026 13:00.'],
      ['P', 'Cuando caduque, todos los dispositivos rechazarán la web.'],
      ['P', QUE_HACER_ES],
    ],
  );
  const pagina = readFileSync(new URL('../../web/administracion/index.html', import.meta.url), 'utf8');
  assert.match(pagina, /<section class="tarjeta" aria-labelledby="titulo-firma-web">/u);
  assert.match(pagina, /<h3 id="titulo-firma-web" data-texto="panel\.firma\.titulo">Firma de la web<\/h3>/u);
  assert.match(pagina, /<div id="estado-firma-web" role="status" aria-live="polite"><\/div>/u);
  assert.equal(es['panel.firma.titulo'], 'Firma de la web');
  assert.equal(ca['panel.firma.titulo'], 'Signatura del web');
});

test('la firma se lee al arrancar y al entrar en el panel, y solo se repinta si cambia lo que dice', async (t) => {
  const { destino, documento } = dom(t);
  fijarReloj(t, AHORA_ISO);
  activarIdiomaPanel('es');
  let cuerpo = JSON.stringify(firmas(enDias(HOLGADOS), LEJOS));
  let pedidos = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    pedidos += 1;
    return new Response(cuerpo);
  });
  const firma = iniciarFirmaWeb();
  assert.equal(destino.textContent, '', 'antes de la respuesta no se afirma nada');
  await avanzar();
  assert.match(destino.textContent, /^VigenteQuedan 200 días/u);
  const pintado = destino.children[0];
  firma.traducir();
  assert.equal(destino.children[0], pintado, 'lo mismo no se vuelve a pintar');
  activarIdiomaPanel('ca');
  firma.traducir();
  assert.match(destino.textContent, /^VigentQueden 200 dies/u);
  cuerpo = JSON.stringify(firmas(enDias(TRES_DIAS), LEJOS));
  documento.dispatchEvent(new Event('panel:entrar'));
  await avanzar();
  assert.equal(pedidos, 2);
  assert.match(destino.textContent, /^Cal renovar jaQueden 3 dies/u);
});

test('el panel pinta la firma de la web en el Inicio y la traduce con el resto', async (t) => {
  const p = await prepararPanel(t);
  t.after(() => activarIdiomaPanel());
  await avanzar();
  // El panel de prueba es como la web de hoy: sin raíz de firmas, su archivo no existe.
  assert.equal(
    p.campo('estado-firma-web').textContent,
    'Sin firmasNo hay archivo de firmas: esta web no lleva firmas y no tiene nada que caduque.',
  );
  p.cambiarIdioma('ca');
  assert.equal(
    p.campo('estado-firma-web').textContent,
    'Sense signaturesNo hi ha fitxer de signatures: aquest web no porta signatures i no té res que caduqui.',
  );
});
