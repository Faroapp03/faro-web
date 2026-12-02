import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { huellasDeModulosVersion, leerSelectorVersion } from '../../herramientas/cloudflare/leer-selector-version.ts';

const LONGITUD_ID = 32;
const BASE_HEX = 16;
const MAX_PAGINAS = 12;
const PERMISO_PRIVADO = 0o600;
const VERSION = '22222222-2222-4222-8222-222222222222';
const PRINCIPAL = { name: 'faro-principal', id: 'a'.repeat(LONGITUD_ID) };
const CURSOS = { name: 'faro-cursos', id: 'b'.repeat(LONGITUD_ID) };
const SELECTOR = "export const ranuraActiva = 'A';\n";
const contenido = Buffer.from(SELECTOR).toString('base64');
type Pagina = { filas: unknown[]; info?: Record<string, unknown> };

function solicitudDePrueba(t: TestContext) {
  const directorio = mkdtempSync(join(realpathSync(tmpdir()), 'selector-'));
  t.after(() => rmSync(directorio, { recursive: true, force: true }));
  const tokenAnterior = process.env.CLOUDFLARE_API_TOKEN;
  process.env.CLOUDFLARE_API_TOKEN = 'prueba';
  t.after(() => {
    if (tokenAnterior === undefined) {
      delete process.env.CLOUDFLARE_API_TOKEN;
    } else {
      process.env.CLOUDFLARE_API_TOKEN = tokenAnterior;
    }
  });
  function perfil(nombre: string, archivo: string): string {
    const ruta = join(directorio, archivo);
    const ejemplo = new URL(`../../config/cloudflare/${archivo}`, import.meta.url);
    const config = JSON.parse(readFileSync(ejemplo, 'utf8'));
    config.account_id = 'e'.repeat(LONGITUD_ID);
    config.name = nombre;
    if (config.services) {
      config.services.find((s: { binding: string }) => s.binding === 'CURSOS').service = CURSOS.name;
    }
    writeFileSync(ruta, JSON.stringify(config), { mode: PERMISO_PRIVADO });
    return ruta;
  }
  return {
    configuracion: perfil(PRINCIPAL.name, 'wrangler.example.jsonc'),
    configuracionCursos: perfil(CURSOS.name, 'wrangler.cursos.example.jsonc'),
    versionId: VERSION,
  };
}
function proveedor(paginas: Pagina[], id = PRINCIPAL.id) {
  const consultas: string[] = [];
  const pedir: typeof fetch = async (recurso) => {
    const url = new URL(String(recurso));
    if (url.pathname.includes('/versions/')) {
      consultas.push('version');
      assert.ok(url.pathname.endsWith(`/workers/workers/${id}/versions/${VERSION}`));
      return Response.json({
        success: true,
        result: { id: VERSION, modules: [{ name: 'selector.mjs', content_base64: contenido }] },
      });
    }
    const pagina = Number(url.searchParams.get('page'));
    assert.equal(pagina, consultas.length + 1);
    assert.equal(url.searchParams.get('per_page'), '100');
    consultas.push(String(pagina));
    const datos = paginas[pagina - 1];
    assert.ok(datos, 'Petición fuera de la secuencia esperada');
    return Response.json({ success: true, result: datos.filas, result_info: { page: pagina, ...datos.info } });
  };
  return { consultas, pedir };
}

const ajeno = (n: number) => ({ name: `otro-${n}`, id: n.toString(BASE_HEX).padStart(LONGITUD_ID, '0') });
const casos: Array<[string, Pagina[], number]> = [
  [
    'nombre duplicado después de una página corta',
    [{ filas: [PRINCIPAL] }, { filas: [{ ...CURSOS, name: PRINCIPAL.name }] }],
    2,
  ],
  ['el mismo ID con otro nombre', [{ filas: [PRINCIPAL] }, { filas: [{ ...CURSOS, id: PRINCIPAL.id }] }], 2],
  ['fila mal formada después del nombre correcto', [{ filas: [PRINCIPAL, {}] }], 1],
  ['la página recibida difiere de la solicitada', [{ filas: [PRINCIPAL] }, { filas: [], info: { page: 1 } }], 2],
  ['catálogo terminado sin el Worker', [{ filas: [CURSOS] }, { filas: [] }], 2],
  ['desaparece el total anunciado', [{ filas: [PRINCIPAL], info: { total_pages: 2 } }, { filas: [] }], 2],
  [
    'cambia el total anunciado',
    [
      { filas: [PRINCIPAL], info: { total_pages: 2 } },
      { filas: [CURSOS], info: { total_pages: 3 } },
    ],
    2,
  ],
  ['total anómalo declarado', [{ filas: [PRINCIPAL], info: { total_pages: null } }], 1],
  ['número de filas contradice el cuerpo', [{ filas: [PRINCIPAL], info: { count: 0 } }], 1],
  ['límite de página incompatible con sus filas', [{ filas: [PRINCIPAL, CURSOS], info: { per_page: 1 } }], 1],
  [
    'cambia el tamaño efectivo de página',
    [
      { filas: [PRINCIPAL], info: { per_page: 2 } },
      { filas: [], info: { per_page: 3 } },
    ],
    2,
  ],
  ['total explícito supera el tope', [{ filas: [PRINCIPAL], info: { total_pages: 13 } }], 1],
  ['página sobredimensionada', [{ filas: [PRINCIPAL, ...Array.from({ length: 100 }, (_, i) => ajeno(i))] }], 1],
  ['página vacía cuando aún se anuncian más', [{ filas: [], info: { total_pages: 2 } }], 1],
  [
    'agota el tope antes de demostrar el final',
    [{ filas: [PRINCIPAL] }, ...Array.from({ length: MAX_PAGINAS - 1 }, (_, i) => ({ filas: [ajeno(i)] }))],
    MAX_PAGINAS,
  ],
];

test('el catálogo del selector demuestra una identidad única antes de leer el UUID', async (t) => {
  const solicitud = solicitudDePrueba(t);
  await t.test('sin total_pages continúa tras una página corta incluso si ya encontró el nombre', async () => {
    const cf = proveedor([{ filas: [PRINCIPAL] }, { filas: [CURSOS] }, { filas: [] }]);
    assert.equal((await leerSelectorVersion(solicitud, cf.pedir)).selector, SELECTOR);
    assert.deepEqual(cf.consultas, ['1', '2', '3', 'version']);
  });
  await t.test('la lectura del inventario de Cursos encuentra el nombre en otra página', async () => {
    const cf = proveedor([{ filas: [PRINCIPAL] }, { filas: [CURSOS] }, { filas: [] }], CURSOS.id);
    assert.ok((await huellasDeModulosVersion(solicitud, 'cursos', cf.pedir)).modulos['selector.mjs']);
    assert.deepEqual(cf.consultas, ['1', '2', '3', 'version']);
  });
  await t.test('con total estable termina en la última página anunciada', async () => {
    const cf = proveedor([
      { filas: [CURSOS], info: { total_pages: 2 } },
      { filas: [PRINCIPAL], info: { total_pages: 2 } },
    ]);
    assert.equal((await leerSelectorVersion(solicitud, cf.pedir)).selector, SELECTOR);
    assert.deepEqual(cf.consultas, ['1', '2', 'version']);
  });
  for (const [causa, paginas, peticiones] of casos) {
    await t.test(causa, async () => {
      const cf = proveedor(paginas);
      await assert.rejects(leerSelectorVersion(solicitud, cf.pedir), { codigo: 'resultado-invalido' });
      assert.equal(cf.consultas.length, peticiones);
      assert.ok(!cf.consultas.includes('version'));
    });
  }
});
