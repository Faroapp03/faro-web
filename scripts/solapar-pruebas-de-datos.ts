// El solape de las pruebas de los datos (scripts/verificar-datos.ts): cuántos procesos caben a la vez en la máquina y
// qué módulos de Python pueden adelantarse mientras Node comprueba el paquete. No decide qué se ejecuta: cada módulo
// elegido corre una sola vez, entero y en un proceso, y la comprobación falla si falla cualquiera de ellos.
import { FalloDeComprobacion } from './fallo-de-comprobacion.ts';
import { PROCESOS_DE_PYTHON } from './reparto-de-pruebas-python.ts';

const MS_POR_SEGUNDO = 1000;
const CPU_AMPLIA = 8;
const RAM_AMPLIA = 12_884_901_888; // 12 GiB
const DISCO_AMPLIO = 8_589_934_592; // 8 GiB
const PERFIL_AMPLIO = { node: 4, python: 6 } as const;
const PERFIL_BASE = { node: 2, python: PROCESOS_DE_PYTHON } as const;

/**
 * Las plazas de la comprobación de los datos. El perfil amplio se reserva a ejecutores con CPU, memoria disponible y
 * espacio en los temporales para las instalaciones independientes; a cualquier otro le queda el perfil base, que son
 * los dos procesos de Node y los PROCESOS_DE_PYTHON de siempre. Adelantar un proceso de Python mientras corre Node
 * exige tantas CPU como procesos a la vez tiene el perfil base: con menos, todo va en serie como antes.
 *
 * @param cpu - Los procesadores de que dispone este proceso.
 * @param memoriaDisponible - Los bytes de memoria disponibles al empezar.
 * @param discoDisponible - Los bytes libres donde se crean los temporales.
 * @returns Los procesos de Node y de Python a la vez, y si se adelantan los módulos con instalación propia.
 */
export function presupuestoDeDatos(cpu: number, memoriaDisponible: number, discoDisponible: number) {
  const plazas =
    cpu >= CPU_AMPLIA && memoriaDisponible >= RAM_AMPLIA && discoDisponible >= DISCO_AMPLIO
      ? PERFIL_AMPLIO
      : PERFIL_BASE;
  return { ...plazas, adelantar: cpu >= PROCESOS_DE_PYTHON };
}

/**
 * Los tres ensayos más largos de scripts/duraciones-pruebas-python.json. Cada uno crea su instalación, su almacén y su
 * salida dentro de su propio temporal y del producto solo lee, así que pueden adelantarse mientras Node comprueba el
 * paquete construido. El resto espera a Node, incluidas las pruebas que aparezcan en revisiones futuras.
 */
export const MODULOS_CON_INSTALACION_PROPIA: ReadonlySet<string> = new Set([
  'plataforma_datos.orquestacion.pruebas.test_actualizacion_por_modulos',
  'plataforma_datos.cursos.pruebas.test_ciber_bajas',
  'plataforma_datos.orquestacion.pruebas.test_ensayo_circuito',
]);

/** Una plaza cuenta como libre tanto al salir con éxito como al fallar; el llamador conserva el veredicto. */
function alCerrar(proceso: Promise<unknown>): Promise<void> {
  return proceso.then(
    () => undefined,
    () => undefined,
  );
}

/**
 * Cada plaza toma el siguiente lote al quedar libre. Una plaza ocupada por el trabajo adelantado se incorpora cuando
 * este termina; si antes acaba una hermana, es ella quien toma el siguiente lote. Así nunca corren más procesos que
 * plazas, contando el adelantado. El orden de los resultados es el del reparto, también ante un error.
 *
 * @param lotes - Los lotes, en el orden del reparto.
 * @param plazas - Cuántos procesos a la vez, contando el adelantado si sigue en marcha.
 * @param ejecutar - Lanza un lote y devuelve su salida.
 * @param ocupada - El cierre del proceso adelantado, si ocupa una plaza.
 * @returns El resultado de cada lote, cumplido o rechazado, en el orden de los lotes.
 */
export async function ejecutarLotesConUnaPlazaOcupada<T>(
  lotes: readonly T[],
  plazas: number,
  ejecutar: (lote: T, indice: number) => Promise<string>,
  ocupada?: Promise<void>,
): Promise<PromiseSettledResult<string>[]> {
  if (!Number.isSafeInteger(plazas) || plazas < 1) {
    throw new Error('El reparto exige al menos una plaza de Python');
  }
  const resultados: PromiseSettledResult<string>[] = [];
  const pendientes = lotes.entries();
  const atender = async (): Promise<void> => {
    for (const [indice, lote] of pendientes) {
      try {
        resultados[indice] = { status: 'fulfilled', value: await ejecutar(lote, indice) };
      } catch (reason) {
        resultados[indice] = { status: 'rejected', reason };
      }
    }
  };
  const trabajadores = Array.from({ length: Math.min(ocupada ? plazas - 1 : plazas, lotes.length) }, atender);
  if (ocupada && lotes.length >= plazas) {
    // Si un trabajador ya agotó la cola, tampoco hace falta esperar al proceso adelantado para acabar estos lotes.
    trabajadores.push(Promise.race([ocupada, ...trabajadores]).then(atender));
  }
  await Promise.all(trabajadores);
  return resultados;
}

/** El proceso adelantado mientras sigue en marcha: su cierre, sus módulos y lo que lleva ejecutándose. */
export interface PlazaAdelantada {
  readonly cierre: Promise<void>;
  readonly modulos: readonly string[];
  readonly segundosTranscurridos: number;
}

/**
 * Lo que se estima que le queda al proceso adelantado, por la duración medida de sus módulos. Solo orienta el reparto
 * de los demás: el cupo lo impone ejecutarLotesConUnaPlazaOcupada, no esta cifra.
 *
 * @param plaza - El proceso adelantado, si sigue en marcha.
 * @param segundos - La duración medida de cada módulo.
 * @returns Los segundos estimados, nunca negativos; cero sin proceso adelantado.
 */
export function segundosPendientes(
  plaza: PlazaAdelantada | undefined,
  segundos: Readonly<Record<string, number>>,
): number {
  if (!plaza) {
    return 0;
  }
  const medidos = plaza.modulos.reduce((suma, modulo) => suma + (segundos[modulo] ?? 0), 0);
  return Math.max(0, medidos - plaza.segundosTranscurridos);
}

/**
 * El plazo de una etapa es uno solo aunque sus procesos no empiecen a la vez: el que espera una plaza dispone de lo que
 * queda, no de un plazo nuevo. Así el solape no alarga la suma de los plazos de la comprobación, que es lo que cubre
 * el tope de su orden (plataforma_datos/orquestacion/ordenes_de_la_actualizacion.py).
 *
 * @param plazoMs - El plazo de la etapa entera.
 * @param transcurridoMs - Lo que lleva la etapa cuando este proceso va a empezar.
 * @param nombre - El proceso, para decir cuál no llegó a empezar.
 * @returns Los milisegundos que le quedan: al menos uno y nunca más que el plazo.
 * @throws {FalloDeComprobacion} Si la etapa ya agotó su plazo: el proceso no se lanza y cuenta como fallo.
 */
export function plazoRestante(plazoMs: number, transcurridoMs: number, nombre: string): number {
  const restante = Math.ceil(plazoMs - transcurridoMs);
  if (!(restante >= 1)) {
    throw new FalloDeComprobacion(`${nombre}: no llega a empezar dentro del plazo de ${plazoMs} ms de su etapa`);
  }
  return Math.min(restante, plazoMs);
}

/**
 * Ejecuta las pruebas Node y las de Python de los datos. Con margen de CPU, los módulos con instalación propia
 * arrancan en un proceso a la vez que Node, y el resto de Python empieza al terminar Node, como siempre. Espera a
 * todo lo lanzado antes de concluir: un fallo de Node, del proceso adelantado o del resto hace fallar el conjunto, y
 * si fallan dos se informan los dos.
 *
 * @param modulos - Los módulos de Python elegidos, en el orden de un solo proceso.
 * @param presupuesto - Las plazas de esta máquina (presupuestoDeDatos).
 * @param comprobarNode - Ejecuta las pruebas Node y exige que se ejecutaran todas.
 * @param comprobarPython - Ejecuta unos módulos en procesos, con una plaza ya ocupada si se le indica.
 * @throws {FalloDeComprobacion} Con la causa de cada parte que falló.
 */
export async function ejecutarUnidadesDeDatos(
  modulos: readonly string[],
  presupuesto: ReturnType<typeof presupuestoDeDatos>,
  comprobarNode: () => Promise<void>,
  comprobarPython: (modulos: readonly string[], procesos: number, ocupada?: PlazaAdelantada) => Promise<number>,
): Promise<void> {
  const tempranos = modulos.filter((modulo) => MODULOS_CON_INSTALACION_PROPIA.has(modulo));
  if (!presupuesto.adelantar || !tempranos.length) {
    await comprobarNode();
    await comprobarPython(modulos, presupuesto.python);
    return;
  }

  const resto = modulos.filter((modulo) => !MODULOS_CON_INSTALACION_PROPIA.has(modulo));
  const inicio = performance.now();
  const adelantado = comprobarPython(tempranos, 1);
  let sigueOcupada = true;
  const cierre = alCerrar(adelantado).then(() => {
    sigueOcupada = false;
  });
  const nodosYModulosRestantes = async (): Promise<void> => {
    await comprobarNode();
    if (resto.length) {
      const segundosTranscurridos = (performance.now() - inicio) / MS_POR_SEGUNDO;
      const plaza = sigueOcupada ? { cierre, modulos: tempranos, segundosTranscurridos } : undefined;
      await comprobarPython(resto, presupuesto.python, plaza);
    }
  };
  const [principal, aislado] = await Promise.allSettled([nodosYModulosRestantes(), adelantado]);
  if (principal.status === 'rejected') {
    if (aislado.status === 'rejected') {
      // El mensaje de cada causa, entero y sin el nombre de su clase: es la salida de la que el informe saca los fallos.
      const texto = (causa: unknown): string => (causa instanceof Error ? causa.message : String(causa));
      throw new FalloDeComprobacion(
        `${texto(principal.reason)}\n\nPruebas Python adelantadas:\n${texto(aislado.reason)}`,
        {
          cause: principal.reason,
          codigo: principal.reason instanceof FalloDeComprobacion ? principal.reason.codigo : undefined,
        },
      );
    }
    throw principal.reason;
  }
  if (aislado.status === 'rejected') {
    throw aislado.reason;
  }
}
