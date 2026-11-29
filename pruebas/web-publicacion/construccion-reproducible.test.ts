// La construcción no depende de dónde está la carpeta temporal: con dos TMPDIR de profundidad distinta, la misma web.
// Se construye firmada, con una cadena de prueba: todo sale igual, byte a byte, salvo la firma del manifiesto, que es
// nueva en cada construcción (ML-DSA no es determinista y la declaración lleva su hora), y la huella de esa firma en
// la lista FIRMAS del service worker. Las dos firmas valen para el mismo manifiesto.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { comprobarFirmaPublicada, FIRMA_PUBLICADA } from '../../herramientas/firmas/firmar-manifiesto.ts';
import { entornoConRaizDePrueba, raizDeLaConstruccion } from '../../herramientas/firmas/raiz-de-prueba.ts';
import { construirWebLocal } from '../../herramientas/web/construir.ts';
import { MANIFIESTO_PUBLICADO } from '../../herramientas/web/manifiesto-del-dispositivo.ts';
import { huella } from '../../web/scripts/firmas/firmas.js';

const SERVICE_WORKER = 'service-worker.js';

function archivos(web: string): Map<string, Buffer> {
  return new Map(
    readdirSync(web, { recursive: true, withFileTypes: true })
      .filter((entrada) => entrada.isFile())
      .map((entrada) => {
        const ruta = join(entrada.parentPath, entrada.name);
        return [ruta.slice(web.length + 1), readFileSync(ruta)] as const;
      })
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

/** El service worker sin la huella de la firma de su construcción, que es lo único suyo que cambia con ella. */
function sinLaHuellaDeLaFirma(web: Map<string, Buffer>): string {
  const firma = web.get(FIRMA_PUBLICADA);
  assert.ok(firma, 'la web va firmada');
  const servicio = web.get(SERVICE_WORKER)?.toString('utf8') ?? '';
  assert.ok(servicio.includes(huella(firma)), 'FIRMAS lleva la huella de la firma publicada');
  return servicio.replace(huella(firma), '');
}

test('dos TMPDIR de profundidad distinta dan la misma web construida, salvo la firma de cada una', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'faro-reproducible-'));
  const anterior = process.env.TMPDIR;
  t.after(() => {
    process.env.TMPDIR = anterior;
    rmSync(base, { recursive: true, force: true });
  });
  t.mock.method(console, 'warn', () => {});
  const somera = join(base, 'a');
  const honda = join(base, 'b', 'una', 'carpeta', 'mucho', 'mas', 'honda');
  mkdirSync(somera, { recursive: true });
  mkdirSync(honda, { recursive: true });
  const dePrueba = entornoConRaizDePrueba();
  const { raices } = raizDeLaConstruccion(dePrueba);
  process.env.TMPDIR = somera;
  const primera = await construirWebLocal(join(base, 'primera'), { ...process.env, ...dePrueba });
  process.env.TMPDIR = honda;
  const segunda = await construirWebLocal(join(base, 'segunda'), { ...process.env, ...dePrueba });
  process.env.TMPDIR = anterior;
  const uno = archivos(primera.web);
  const dos = archivos(segunda.web);
  assert.deepEqual([...dos.keys()], [...uno.keys()]);
  for (const [ruta, bytes] of uno) {
    if (ruta !== FIRMA_PUBLICADA && ruta !== SERVICE_WORKER) {
      assert.ok(bytes.equals(dos.get(ruta) ?? Buffer.alloc(0)), ruta);
    }
  }
  assert.equal(sinLaHuellaDeLaFirma(dos), sinLaHuellaDeLaFirma(uno));
  assert.equal(segunda.huellaMapaModulos, primera.huellaMapaModulos);
  assert.deepEqual(segunda.raizDePrueba, raices);
  for (const [web, { version }] of [
    [uno, primera],
    [dos, segunda],
  ] as const) {
    const manifiesto = web.get(MANIFIESTO_PUBLICADO);
    const firma = web.get(FIRMA_PUBLICADA);
    assert.ok(manifiesto && firma);
    comprobarFirmaPublicada(manifiesto, firma, version, { raices });
  }
});
