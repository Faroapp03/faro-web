// El solape de las pruebas de los datos (scripts/solapar-pruebas-de-datos.ts) no quita ni repite ninguna: cada módulo
// elegido se ejecuta una vez, nunca corren más procesos que plazas, el plazo de la etapa sigue siendo uno solo y un
// fallo de Node, del proceso adelantado o del resto hace fallar la comprobación con su causa.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as turno } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { FalloDeComprobacion } from '../../scripts/fallo-de-comprobacion.ts';
import {
  DURACIONES_PYTHON,
  leerDuracionesPython,
  PROCESOS_DE_PYTHON,
  repartirPruebasPython,
} from '../../scripts/reparto-de-pruebas-python.ts';
import {
  ejecutarLotesConUnaPlazaOcupada,
  ejecutarUnidadesDeDatos,
  MODULOS_CON_INSTALACION_PROPIA,
  plazoRestante,
  presupuestoDeDatos,
  segundosPendientes,
} from '../../scripts/solapar-pruebas-de-datos.ts';
import { probarPythonEnProcesos, pruebasPythonDeDatos } from '../../scripts/verificar-datos.ts';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const CPU_CON_MARGEN = 4;
const CPU_AMPLIA = 8;
const MEMORIA_AMPLIA = 12_884_901_888;
const ESPACIO_AMPLIO = 8_589_934_592;
const PLAZAS_DE_PRUEBAS = 3;
const PLAZAS_AMPLIAS = 6;
const PLAZO_DE_ENSAYO_MS = 1000;
/** Menos de lo que tarda el primer módulo del ensayo con procesos de verdad, que duerme medio segundo. */
const PLAZO_QUE_NO_ALCANZA_MS = 300;

test('amplía las plazas únicamente cuando alcanzan CPU, memoria y espacio de los temporales', () => {
  const amplio = { node: 4, python: 6, adelantar: true };
  const base = { node: 2, python: PLAZAS_DE_PRUEBAS, adelantar: true };
  assert.deepEqual(presupuestoDeDatos(CPU_AMPLIA, MEMORIA_AMPLIA, ESPACIO_AMPLIO), amplio);
  assert.deepEqual(presupuestoDeDatos(CPU_AMPLIA - 1, MEMORIA_AMPLIA, ESPACIO_AMPLIO), base);
  assert.deepEqual(presupuestoDeDatos(CPU_AMPLIA, MEMORIA_AMPLIA - 1, ESPACIO_AMPLIO), base);
  assert.deepEqual(presupuestoDeDatos(CPU_AMPLIA, MEMORIA_AMPLIA, ESPACIO_AMPLIO - 1), base);
});

test('con menos CPU que procesos tiene el perfil base no se adelanta nada, sobre la memoria y el disco que sea', () => {
  const enSerie = { node: 2, python: PLAZAS_DE_PRUEBAS, adelantar: false };
  assert.deepEqual(presupuestoDeDatos(1, MEMORIA_AMPLIA, ESPACIO_AMPLIO), enSerie);
  assert.deepEqual(presupuestoDeDatos(PLAZAS_DE_PRUEBAS - 1, MEMORIA_AMPLIA, ESPACIO_AMPLIO), enSerie);
  assert.equal(presupuestoDeDatos(PLAZAS_DE_PRUEBAS, 0, 0).adelantar, true);
});

const CODIGO_DE_NODE = 9;
const CIRCUITO = 'plataforma_datos.orquestacion.pruebas.test_ensayo_circuito';
const BAJAS = 'plataforma_datos.cursos.pruebas.test_ciber_bajas';

test('el lote aislado arranca con Node y todos los módulos elegidos, también los nuevos, se ejecutan una vez', async () => {
  const nodo = Promise.withResolvers<void>();
  const circuito = Promise.withResolvers<number>();
  const ejecuciones: string[][] = [];
  const conjunto = ejecutarUnidadesDeDatos(
    ['nuevo', CIRCUITO, 'conocido', BAJAS],
    presupuestoDeDatos(CPU_CON_MARGEN, 0, 0),
    () => nodo.promise,
    async (modulos, plazas, ocupada) => {
      ejecuciones.push([...modulos]);
      if (plazas === 1) {
        return circuito.promise;
      }
      assert.ok(ocupada);
      return 2;
    },
  );
  assert.deepEqual(ejecuciones, [[CIRCUITO, BAJAS]]);
  nodo.resolve();
  await turno();
  assert.deepEqual(ejecuciones, [
    [CIRCUITO, BAJAS],
    ['nuevo', 'conocido'],
  ]);
  const fallo = new FalloDeComprobacion('Prueba adelantada fallida', { codigo: 7 });
  circuito.reject(fallo);
  await assert.rejects(conjunto, (error) => error === fallo);
});

test('sobre dos CPU y cuando faltan los módulos aislados conserva las comprobaciones en serie', async () => {
  for (const [procesadores, modulos] of [
    [2, [CIRCUITO, BAJAS]],
    [CPU_CON_MARGEN, ['nuevo']],
  ] as const) {
    const orden: string[] = [];
    await ejecutarUnidadesDeDatos(
      modulos,
      presupuestoDeDatos(procesadores, 0, 0),
      async () => {
        orden.push('node');
      },
      async (lote, plazas) => {
        assert.deepEqual(lote, modulos);
        assert.equal(plazas, PLAZAS_DE_PRUEBAS);
        orden.push('python');
        return lote.length;
      },
    );
    assert.deepEqual(orden, ['node', 'python']);
  }
});

test('un fallo de Node impide empezar los módulos pendientes y se conservan ambas causas', async () => {
  const python: string[][] = [];
  await assert.rejects(
    ejecutarUnidadesDeDatos(
      [CIRCUITO, 'pendiente'],
      presupuestoDeDatos(PLAZAS_DE_PRUEBAS, 0, 0),
      async () => {
        throw new FalloDeComprobacion('Fallo Node', { codigo: CODIGO_DE_NODE });
      },
      async (modulos) => {
        python.push([...modulos]);
        throw new Error('Fallo Python');
      },
    ),
    (error) =>
      error instanceof FalloDeComprobacion &&
      error.codigo === CODIGO_DE_NODE &&
      error.message === 'Fallo Node\n\nPruebas Python adelantadas:\nFallo Python',
  );
  assert.deepEqual(python, [[CIRCUITO]]);
});

test('el último lote espera a una plaza y arranca tanto si se libera la adelantada como si falla una hermana', async () => {
  for (const liberarAdelantado of [true, false]) {
    const adelantado = Promise.withResolvers<void>();
    const lotes = Array.from({ length: 3 }, () => Promise.withResolvers<string>());
    const vivos: number[] = [];
    const resultados = ejecutarLotesConUnaPlazaOcupada(
      lotes,
      PLAZAS_DE_PRUEBAS,
      (lote, i) => {
        vivos.push(i);
        return lote.promise;
      },
      adelantado.promise,
    );
    await turno();
    assert.deepEqual(vivos, [0, 1]);
    if (liberarAdelantado) {
      adelantado.resolve();
    } else {
      lotes[0]?.reject(new Error('Fallo de la primera hermana'));
    }
    await turno();
    assert.deepEqual(vivos, [0, 1, 2]);
    for (const lote of lotes) {
      lote.resolve('OK');
    }
    const estados = (await resultados).map(({ status }) => status);
    assert.deepEqual(estados, [liberarAdelantado ? 'fulfilled' : 'rejected', 'fulfilled', 'fulfilled']);
    adelantado.resolve();
  }
});

test('reparte lotes sucesivos sin superar el cupo y devuelve cada resultado en el orden del reparto', async () => {
  const adelantado = Promise.withResolvers<void>();
  let activos = 1;
  let maximo = activos;
  const ejecuciones: string[] = [];
  const lotes = ['a', 'b', 'c', 'd', 'e', 'f'];
  const resultados = await ejecutarLotesConUnaPlazaOcupada(
    lotes,
    PLAZAS_DE_PRUEBAS,
    async (lote) => {
      activos++;
      maximo = Math.max(maximo, activos);
      ejecuciones.push(lote);
      await turno();
      if (lote === 'a') {
        activos--;
        adelantado.resolve();
      }
      activos--;
      return lote;
    },
    adelantado.promise,
  );
  assert.equal(maximo, PLAZAS_DE_PRUEBAS);
  assert.equal(activos, 0);
  assert.deepEqual(ejecuciones, lotes);
  assert.deepEqual(
    resultados,
    lotes.map((value) => ({ status: 'fulfilled', value })),
  );
});

test('la estimación de la plaza ocupada redistribuye la carga sin sumar trabajo ficticio ni eliminar módulos', () => {
  const pesos = { a: 10, b: 9, c: 6, d: 5 };
  const segundosPendientes = 8;
  const reparto = repartirPruebasPython(Object.keys(pesos), pesos, 2, segundosPendientes);
  assert.deepEqual(reparto.lotes, [
    { modulos: ['a', 'c', 'd'], segundos: pesos.a + pesos.c + pesos.d },
    { modulos: ['b'], segundos: pesos.b },
  ]);
});

test('una plaza que ya terminó deja todo el cupo y nunca se invoca unittest con un lote vacío', async () => {
  for (const resto of [[], ['nuevo']]) {
    const nodo = Promise.withResolvers<void>();
    const ejecutados: string[][] = [];
    const fin = ejecutarUnidadesDeDatos(
      [CIRCUITO, ...resto],
      presupuestoDeDatos(CPU_CON_MARGEN, 0, 0),
      () => nodo.promise,
      async (modulos, _plazas, ocupada) => {
        assert.equal(ocupada, undefined);
        assert.ok(modulos.length);
        ejecutados.push([...modulos]);
        return modulos.length;
      },
    );
    await turno();
    nodo.resolve();
    await fin;
    assert.deepEqual(ejecutados.flat(), [CIRCUITO, ...resto]);
  }
});

test('cada módulo adelantado es de la selección del ciclo y tiene su duración medida', () => {
  const elegidos = new Set(pruebasPythonDeDatos(RAIZ));
  const { segundos } = leerDuracionesPython(RAIZ);
  assert.ok(MODULOS_CON_INSTALACION_PROPIA.size > 0);
  for (const modulo of MODULOS_CON_INSTALACION_PROPIA) {
    assert.ok(elegidos.has(modulo), `${modulo} ya no está en la selección del ciclo: retíralo de los adelantados`);
    assert.ok(Object.hasOwn(segundos, modulo), `${modulo} no tiene duración medida en ${DURACIONES_PYTHON}`);
  }
});

test('con la selección real, adelantando o en serie, se ejecuta cada módulo una sola vez y ninguno más', async () => {
  const elegidos = pruebasPythonDeDatos(RAIZ);
  for (const cpu of [1, 2, PLAZAS_DE_PRUEBAS, CPU_AMPLIA]) {
    const ejecutados: string[] = [];
    await ejecutarUnidadesDeDatos(
      elegidos,
      presupuestoDeDatos(cpu, MEMORIA_AMPLIA, ESPACIO_AMPLIO),
      async () => undefined,
      async (modulos) => {
        ejecutados.push(...modulos);
        return modulos.length;
      },
    );
    assert.deepEqual(ejecutados.toSorted(), elegidos.toSorted(), `con ${cpu} CPU`);
  }
});

test('con una plaza ocupada el reparto real conserva todos los módulos, y sin ocupación es el de siempre', () => {
  const { segundos } = leerDuracionesPython(RAIZ);
  const resto = pruebasPythonDeDatos(RAIZ).filter((modulo) => !MODULOS_CON_INSTALACION_PROPIA.has(modulo));
  // Lo que puede quedarle al proceso adelantado va de casi nada a la suma de sus módulos; y, de más, una eternidad.
  const adelantados = [...MODULOS_CON_INSTALACION_PROPIA].map((modulo) => segundos[modulo] ?? 0);
  const total = adelantados.reduce((suma, duracion) => suma + duracion, 0);
  const ocupaciones = [1 / 2, ...adelantados, total / 2, total, Number.MAX_SAFE_INTEGER];
  for (const plazas of [PROCESOS_DE_PYTHON, PLAZAS_AMPLIAS]) {
    assert.deepEqual(repartirPruebasPython(resto, segundos, plazas, 0), repartirPruebasPython(resto, segundos, plazas));
    for (const ocupacion of ocupaciones) {
      const { lotes } = repartirPruebasPython(resto, segundos, plazas, ocupacion);
      assert.deepEqual(lotes.flatMap((lote) => lote.modulos).toSorted(), resto.toSorted(), `${plazas}, ${ocupacion}`);
      assert.ok(lotes.length <= plazas && lotes.every((lote) => lote.modulos.length > 0), `${plazas}, ${ocupacion}`);
    }
  }
});

test('cualquier fallo aislado hace fallar el conjunto con su causa, tras esperar a todo lo lanzado', async () => {
  for (const culpable of ['node', 'resto', 'adelantado'] as const) {
    const fallo = new FalloDeComprobacion(`Fallo de ${culpable}`, { codigo: CODIGO_DE_NODE });
    const terminados: string[] = [];
    const conjunto = ejecutarUnidadesDeDatos(
      [CIRCUITO, 'pendiente'],
      presupuestoDeDatos(CPU_CON_MARGEN, 0, 0),
      async () => {
        await turno();
        terminados.push('node');
        if (culpable === 'node') {
          throw fallo;
        }
      },
      async (modulos, plazas) => {
        const parte = plazas === 1 ? 'adelantado' : 'resto';
        await turno();
        await turno();
        terminados.push(parte);
        if (culpable === parte) {
          throw fallo;
        }
        return modulos.length;
      },
    );
    await assert.rejects(conjunto, (error) => error === fallo, culpable);
    const esperados = culpable === 'node' ? ['adelantado', 'node'] : ['adelantado', 'node', 'resto'];
    assert.deepEqual(terminados.toSorted(), esperados, culpable);
  }
});

test('un lote que no llega a lanzarse cuenta como fallo y los demás se ejecutan', async () => {
  const resultados = await ejecutarLotesConUnaPlazaOcupada(['a', 'b', 'c'], 2, (lote) => {
    if (lote === 'b') {
      throw new FalloDeComprobacion('b: no llega a empezar');
    }
    return Promise.resolve(lote);
  });
  assert.deepEqual(
    resultados.map(({ status }) => status),
    ['fulfilled', 'rejected', 'fulfilled'],
  );
});

test('el plazo de la etapa es uno solo: quien espera plaza recibe lo que queda y, agotado, no se lanza', () => {
  const mitad = PLAZO_DE_ENSAYO_MS / 2;
  assert.equal(plazoRestante(PLAZO_DE_ENSAYO_MS, 0, 'Proceso 1'), PLAZO_DE_ENSAYO_MS);
  assert.equal(plazoRestante(PLAZO_DE_ENSAYO_MS, 1 / 2, 'Proceso 2'), PLAZO_DE_ENSAYO_MS);
  assert.equal(plazoRestante(PLAZO_DE_ENSAYO_MS, mitad, 'Proceso 3'), mitad);
  assert.equal(plazoRestante(PLAZO_DE_ENSAYO_MS, PLAZO_DE_ENSAYO_MS - 1 / 2, 'Proceso 3'), 1);
  assert.equal(plazoRestante(PLAZO_DE_ENSAYO_MS, -mitad, 'Proceso 3'), PLAZO_DE_ENSAYO_MS, 'nunca más que el plazo');
  for (const transcurrido of [PLAZO_DE_ENSAYO_MS, PLAZO_DE_ENSAYO_MS + 1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => plazoRestante(PLAZO_DE_ENSAYO_MS, transcurrido, 'Proceso 3'),
      (error) => error instanceof FalloDeComprobacion && /^Proceso 3: no llega a empezar/.test(error.message),
      String(transcurrido),
    );
  }
});

test('lo pendiente del proceso adelantado sale de sus duraciones medidas y nunca es negativo', () => {
  const cierre = Promise.resolve();
  const segundos = { largo: 100, corto: 50 };
  const transcurridos = 30;
  const medidos = ['largo', 'corto'];
  assert.equal(segundosPendientes(undefined, segundos), 0);
  assert.equal(
    segundosPendientes({ cierre, modulos: medidos, segundosTranscurridos: transcurridos }, segundos),
    segundos.largo + segundos.corto - transcurridos,
  );
  assert.equal(
    segundosPendientes({ cierre, modulos: ['largo', 'sin medir'], segundosTranscurridos: transcurridos }, segundos),
    segundos.largo - transcurridos,
  );
  const pasados = segundos.largo + segundos.corto + 1;
  assert.equal(segundosPendientes({ cierre, modulos: medidos, segundosTranscurridos: pasados }, segundos), 0);
});

/** Una raíz con la .venv real y dos módulos: el segundo exige que el primero haya terminado antes de empezar él. */
function raizEnFila(): { raiz: string; modulos: string[] } {
  const raiz = mkdtempSync(join(tmpdir(), 'faro-solape-python-'));
  mkdirSync(join(raiz, '.venv/bin'), { recursive: true });
  symlinkSync(join(RAIZ, '.venv/bin/python'), join(raiz, '.venv/bin/python'));
  mkdirSync(join(raiz, 'scripts'));
  symlinkSync(join(RAIZ, 'scripts/sin_red'), join(raiz, 'scripts/sin_red'));
  mkdirSync(join(raiz, 'ensayo'));
  writeFileSync(join(raiz, 'ensayo/__init__.py'), '');
  writeFileSync(
    join(raiz, 'ensayo/test_primero.py'),
    [
      'import pathlib, time, unittest',
      'class Caso(unittest.TestCase):',
      '    def test_tarda_y_deja_su_marca(self):',
      '        time.sleep(0.5)',
      '        pathlib.Path("primero-terminado").touch()',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(raiz, 'ensayo/test_segundo.py'),
    [
      'import pathlib, unittest',
      'class Caso(unittest.TestCase):',
      '    def test_empieza_cuando_hay_plaza(self):',
      '        self.assertTrue(pathlib.Path("primero-terminado").exists(), "empieza sin plaza libre")',
      '',
    ].join('\n'),
  );
  const modulos = ['ensayo.test_primero', 'ensayo.test_segundo'];
  writeFileSync(
    join(raiz, DURACIONES_PYTHON),
    JSON.stringify({ origen: 'ensayo', segundos: { 'ensayo.test_primero': 2, 'ensayo.test_segundo': 1 } }),
  );
  return { raiz, modulos };
}

test('con procesos de verdad y una plaza ocupada, el segundo lote no empieza hasta que queda una libre', async () => {
  const { raiz, modulos } = raizEnFila();
  const adelantado = Promise.withResolvers<void>();
  try {
    // Dos plazas y una ocupada hasta el final: los dos lotes solo pueden ir uno detrás de otro.
    const plazaOcupada = { cierre: adelantado.promise, modulos: [], segundosTranscurridos: 0 };
    assert.equal(await probarPythonEnProcesos(raiz, modulos, 2, { plazaOcupada }), 2);
  } finally {
    adelantado.resolve();
    rmSync(raiz, { recursive: true, force: true });
  }
});

test('con procesos de verdad, el lote que espera plaza no estrena plazo: agotado el de la etapa, no se lanza', async () => {
  const { raiz, modulos } = raizEnFila();
  const adelantado = Promise.withResolvers<void>();
  try {
    const plazaOcupada = { cierre: adelantado.promise, modulos: [], segundosTranscurridos: 0 };
    await assert.rejects(
      probarPythonEnProcesos(raiz, modulos, 2, { plazaOcupada, plazoMs: PLAZO_QUE_NO_ALCANZA_MS }),
      (error: Error) =>
        /proceso 1 de 2:\n.*proceso 1: supera el plazo de \d+ ms/s.test(error.message) &&
        /proceso 2 de 2:\n.*proceso 2: no llega a empezar dentro del plazo de 300 ms de su etapa/s.test(error.message),
    );
  } finally {
    adelantado.resolve();
    rmSync(raiz, { recursive: true, force: true });
  }
});
