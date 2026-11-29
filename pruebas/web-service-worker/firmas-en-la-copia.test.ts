// El service worker de una web con firmas (FIRMAS no vacía): el manifiesto firmado y su firma son imprescindibles y
// van a la copia con su huella. Si la web los entrega con los bytes de su huella, instala, también tras quedarse sin
// cuota a mitad, y se actualiza desde una versión sin firmas o con otra firma. Si faltan o no cuadran, la instalación
// se rechaza y sigue la copia anterior. El service worker compara huellas; quién firma lo decide el Worker del motor.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BASES, huellaDe, servicio } from './ayudas.ts';

const ARCHIVOS = ['inicio.html', 'sin-conexion.html', 'estilos/base.css'];
const MANIFIESTO = 'firmas/manifiesto.json';
const FIRMA = 'firmas/manifiesto.firma.json';
/** Las cifras de la huella de la firma que lleva el nombre de la copia (catalogo.js, CIFRAS_DE_LA_FIRMA). */
const CIFRAS_DE_LA_FIRMA = 16;
const ANTERIOR = '9d462eb8bdbb21a0';
const NUEVA = '0123456789abcdef';
const NO_ENCONTRADO = 404;

/** FIRMAS con la huella de lo que la red de la prueba entrega por omisión a cada ruta: su dirección. */
const firmasDe = (base: string): [string, string][] =>
  [MANIFIESTO, FIRMA].map((ruta) => [ruta, huellaDe(new URL(ruta, base).pathname)]);

/** Las direcciones de la copia de `sw`, ordenadas. */
const enLaCopia = (sw: ReturnType<typeof servicio>) => [...(sw.guardadas.get(sw.nombreCopia)?.keys() ?? [])].sort();

/** Lo que tiene que haber en la copia de una web con firmas: sus archivos, el manifiesto y la firma. */
const completa = (sw: ReturnType<typeof servicio>) => [...ARCHIVOS, MANIFIESTO, FIRMA].map(sw.urlDe).sort();

for (const base of BASES) {
  test(`una web con firmas instala y guarda su manifiesto y su firma en una copia con la huella de la firma: ${base}`, async () => {
    const firmas = firmasDe(base);
    const sw = servicio(base, { version: NUEVA, archivos: ARCHIVOS, firmas });
    sw.conectar();
    assert.equal(sw.nombreCopia, `faro:${base}:${NUEVA}+${firmas[1]?.[1].slice(0, CIFRAS_DE_LA_FIRMA)}`);
    await sw.instalar();
    assert.deepEqual(enLaCopia(sw), completa(sw));
    await sw.activar();
    assert.deepEqual([sw.saltos, sw.reclamaciones], [0, 1]);
  });

  test(`con firmas, sin cuota en la copia definitiva sigue la anterior y el reintento la completa: ${base}`, async () => {
    const sw = servicio(base, { version: NUEVA, archivos: ARCHIVOS, firmas: firmasDe(base) });
    sw.conectar();
    const anterior = `faro:${base}:${ANTERIOR}`;
    const contenidoAnterior = new Map([[sw.urlDe('inicio.html'), new Response('anterior')]]);
    sw.guardadas.set(anterior, contenidoAnterior);
    let rechazos = 0;
    sw.copias.antesDeGuardar = async (nombre, clave) => {
      if (nombre === sw.nombreCopia && clave === sw.urlDe('sin-conexion.html')) {
        rechazos++;
        throw new DOMException('cuota de ensayo', 'QuotaExceededError');
      }
    };
    await assert.rejects(
      sw.instalar(),
      (error: unknown) => error instanceof DOMException && error.name === 'QuotaExceededError',
    );
    assert.equal(rechazos, 1);
    assert.equal(sw.guardadas.get(anterior), contenidoAnterior);
    assert.equal(sw.guardadas.has(sw.nombreCopia), false);
    assert.equal(sw.guardadas.has(`${sw.nombreCopia}:provisional`), false);
    assert.deepEqual([sw.saltos, sw.reclamaciones], [0, 0]);
    delete sw.copias.antesDeGuardar;
    await sw.instalar();
    assert.deepEqual(enLaCopia(sw), completa(sw));
  });

  test(`una versión sin firmas se actualiza a una con firmas, y esta a otra con la firma renovada: ${base}`, async () => {
    const sinFirmas = servicio(base, { version: ANTERIOR, archivos: ARCHIVOS });
    sinFirmas.conectar();
    await sinFirmas.instalar();
    await sinFirmas.activar();
    assert.equal(sinFirmas.nombreCopia, `faro:${base}:${ANTERIOR}`);

    const firmada = servicio(base, { version: NUEVA, archivos: ARCHIVOS, firmas: firmasDe(base) }, sinFirmas.copias);
    firmada.conectar();
    firmada.registro.waiting = {};
    await firmada.instalar();
    // Mientras la nueva espera, la anterior sigue entera.
    assert.deepEqual(enLaCopia(sinFirmas), ARCHIVOS.map(sinFirmas.urlDe).sort());
    firmada.registro.waiting = null;
    await firmada.activar();
    assert.equal(firmada.guardadas.has(sinFirmas.nombreCopia), false);
    assert.deepEqual(enLaCopia(firmada), completa(firmada));

    // La misma web vuelta a firmar: misma VERSION, otra firma y, con ella, otra copia.
    const otraFirma = 'firma renovada';
    const renovadas: [string, string][] = [
      [MANIFIESTO, firmasDe(base)[0]?.[1] ?? ''],
      [FIRMA, huellaDe(otraFirma)],
    ];
    const renovada = servicio(base, { version: NUEVA, archivos: ARCHIVOS, firmas: renovadas }, firmada.copias);
    renovada.red.respuesta = (url) =>
      new Response(url === renovada.urlDe(FIRMA) ? otraFirma : new URL(url).pathname, {
        headers: { 'content-type': url.endsWith('.html') ? 'text/html' : 'application/octet-stream' },
      });
    renovada.conectar();
    assert.notEqual(renovada.nombreCopia, firmada.nombreCopia);
    renovada.registro.waiting = {};
    await renovada.instalar();
    assert.deepEqual(enLaCopia(firmada), completa(firmada));
    renovada.registro.waiting = null;
    await renovada.activar();
    assert.equal(renovada.guardadas.has(firmada.nombreCopia), false);
    assert.deepEqual(enLaCopia(renovada), completa(renovada));
    assert.equal(
      await renovada.guardadas.get(renovada.nombreCopia)?.get(renovada.urlDe(FIRMA))?.clone().text(),
      otraFirma,
    );
  });

  test(`con firmas, si el manifiesto o la firma faltan o no cuadran, no instala y sigue la anterior: ${base}`, async () => {
    const anterior = `faro:${base}:${ANTERIOR}`;
    const casos: [string, (sw: ReturnType<typeof servicio>) => void, [string, string][]][] = [
      [
        'la firma no es la de su huella',
        () => {},
        [
          [MANIFIESTO, firmasDe(base)[0]?.[1] ?? ''],
          [FIRMA, huellaDe('otra')],
        ],
      ],
      [
        'la web no publica firmas/',
        (sw) => {
          sw.red.respuesta = (url) =>
            url.includes('/firmas/')
              ? new Response('no encontrado', { status: NO_ENCONTRADO })
              : new Response(new URL(url).pathname, {
                  headers: { 'content-type': url.endsWith('.html') ? 'text/html' : 'application/octet-stream' },
                });
        },
        firmasDe(base),
      ],
    ];
    for (const [caso, preparar, firmas] of casos) {
      const sw = servicio(base, { version: NUEVA, archivos: ARCHIVOS, firmas });
      preparar(sw);
      sw.conectar();
      const contenidoAnterior = new Map([[sw.urlDe('inicio.html'), new Response('anterior')]]);
      sw.guardadas.set(anterior, contenidoAnterior);
      await assert.rejects(sw.instalar(), caso);
      assert.equal(sw.guardadas.get(anterior), contenidoAnterior, caso);
      assert.equal(sw.guardadas.has(sw.nombreCopia), false, caso);
      assert.deepEqual([sw.saltos, sw.reclamaciones], [0, 0], caso);
    }
  });
}
