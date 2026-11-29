// «Faro verificable» con el manifiesto de toda la web: el motor y el paquete tienen que llegar enteros; del resto se
// compara lo que el servidor sirve a este dispositivo; lo que el manifiesto marca como fuera de la copia pública
// (`sin_copia`) ni se pide; y lo que sí llega tiene que coincidir.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { huella } from '../../web/scripts/firmas/firmas.js';
import { comprobarLoServido, type Entorno, MANIFIESTO } from '../../web/scripts/verificable/comprobacion.js';
import { enBytes } from '../web-firmas/ayudas.js';

const RAIZ = new URL('https://faro.example/');
const PAQUETE = '0123456789abcdef';
const MOTOR = 'motor/entrada.js';
const DATOS = `paquete/${PAQUETE}/datos.json`;
const PUBLICADOS: Record<string, Uint8Array> = {
  [MOTOR]: enBytes({ motor: 1 }),
  [DATOS]: enBytes({ datos: [] }),
  'inicio.html': enBytes('<!doctype html>'),
  'estilos/base.css': enBytes('body{}'),
  'cursos.html': enBytes('<!doctype html><title>Cursos</title>'),
  'administracion/index.html': enBytes('<!doctype html><title>Panel</title>'),
};
const MANIFIESTO_BYTES = enBytes({
  formato: 1,
  paquete: PAQUETE,
  archivos: Object.fromEntries(Object.entries(PUBLICADOS).map(([ruta, bytes]) => [ruta, huella(bytes)])),
  sin_copia: ['administracion/index.html'],
});

async function comprobar(servidos: Record<string, Uint8Array>) {
  const pedidas: string[] = [];
  const pedir: Entorno['pedir'] = async (direccion) => {
    const ruta = direccion.href.slice(RAIZ.href.length);
    pedidas.push(ruta);
    const bytes = servidos[ruta];
    return bytes ? new Response(new Uint8Array(bytes)) : new Response('', { status: 404 });
  };
  const resultado = await comprobarLoServido({ raiz: RAIZ, raices: [], pedir });
  return { resultado, pedidas };
}

test('compara toda la web servida; una sección cerrada no cuenta y lo reservado ni se pide', async () => {
  const { 'cursos.html': _cerrada, ...servidos } = PUBLICADOS;
  const { resultado, pedidas } = await comprobar({ ...servidos, [MANIFIESTO]: MANIFIESTO_BYTES });
  assert.equal(resultado.veredicto, 'coinciden-sin-firma');
  assert.deepEqual(
    resultado.archivos,
    ['estilos/base.css', 'inicio.html', MOTOR, DATOS].map((ruta) => ({ ruta, estado: 'coincide' })),
  );
  assert.ok(pedidas.includes('cursos.html'));
  assert.ok(!pedidas.includes('administracion/index.html'));
});

test('un archivo de la web que llega con otros bytes no coincide, aunque no sea del motor', async () => {
  const alterada = { ...PUBLICADOS, 'inicio.html': enBytes('<!doctype html><script>otra cosa</script>') };
  const { resultado } = await comprobar({ ...alterada, [MANIFIESTO]: MANIFIESTO_BYTES });
  assert.equal(resultado.veredicto, 'no-coinciden');
  assert.deepEqual(resultado.archivos[0], { ruta: 'inicio.html', estado: 'no-coincide' });
});

test('el motor y el paquete siguen teniendo que llegar enteros', async () => {
  const { [DATOS]: _datos, ...sinDatos } = PUBLICADOS;
  const { resultado } = await comprobar({ ...sinDatos, [MANIFIESTO]: MANIFIESTO_BYTES });
  assert.equal(resultado.veredicto, 'incompleto');
  assert.deepEqual(resultado.archivos[0], { ruta: DATOS, estado: 'no-disponible' });
});
