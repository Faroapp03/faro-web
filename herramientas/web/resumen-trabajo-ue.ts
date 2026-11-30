/**
 * El resumen del trabajo en la Unión Europea (UE-27) que enseña «Datos globales · Unión Europea», con las mismas
 * preguntas que el de Cataluña (resumen-trabajo-region.ts): empleo, contratación, salarios, evolución, exposición y
 * brecha. Las cifras de Eurostat salen del extracto eurostat-ue-trabajo.json, junto a este archivo; la exposición, del
 * índice de la OIT del paquete de datos (`datos/oit.json`), con los nombres de la ISCO-08 en castellano y en catalán.
 * Viaja dentro de datos-globales-ue.html. Lo de la IA (empresas y personas) lo lee la página de datos-globales.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tasaDeEmpleo } from './empleo-desde-2015.ts';
import { paroPorEstudios } from './paro-estudios.ts';
import { personasConEmpleoYEnParo } from './personas-desde-2015.ts';

const MARCA = '<template data-resumen-ue></template>';
const EXTRACTO = join(import.meta.dirname, 'eurostat-ue-trabajo.json');
const GRANDES_GRUPOS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
const CIEN = 100;
/** Los años del empleo anual: el último publicado y el anterior. */
const ANIO = '2025';
const ANIO_ANTERIOR = '2024';
/** Cuántas ocupaciones con más empleo se enseñan, como las de más contratos en Cataluña. */
const OCUPACIONES_DESTACADAS = 6;
/** El índice de la OIT en los cinco niveles del dossier: sin exposición o mínima, y los gradientes 1 a 4. */
const NIVEL_OIT: Readonly<Record<string, number>> = {
  no_expuesta: 1,
  exposicion_minima: 1,
  gradiente_1: 2,
  gradiente_2: 3,
  gradiente_3: 4,
  gradiente_4: 5,
};
/** Eurostat publica las personas en miles. */
const MILES = 1000;
/** Los meses de un año: un contrato de hasta un año dura como mucho doce. */
const MESES_DE_UN_ANIO = 12;
/** Los tramos de duración de los contratos temporales de la tabla lfsa_etgadc de Eurostat, de menos a más. */
const CODIGOS_DE_DURACION = ['M_LT1', 'M1-2', 'M3-5', 'M6-11', 'M12-17', 'M18-23', 'M24-35', 'M_GE36'] as const;

/**
 * Los meses de un tramo de Eurostat, desde y hasta sin incluirlo: «M3-5» va de 3 a 6, «M_LT1» de 0 a 1 y «M_GE36»
 * de 36 en adelante. Salen del propio código, no de una tabla aparte.
 */
function mesesDelTramo(codigo: string): readonly [number, number] {
  const [, menosDe, desde, hasta, desdeEnAdelante] = /^M(?:_LT(\d+)|(\d+)-(\d+)|_GE(\d+))$/.exec(codigo) ?? [];
  if (menosDe !== undefined) {
    return [0, Number(menosDe)];
  }
  if (desde !== undefined && hasta !== undefined) {
    return [Number(desde), Number(hasta) + 1];
  }
  if (desdeEnAdelante !== undefined) {
    return [Number(desdeEnAdelante), Number.POSITIVE_INFINITY];
  }
  throw new Error(`Tramo de duración de Eurostat sin forma conocida: ${codigo}`);
}

/** Los tramos de duración, en meses (desde, hasta). */
const DURACIONES: readonly (readonly [string, number, number])[] = CODIGOS_DE_DURACION.map(
  (codigo) => [codigo, ...mesesDelTramo(codigo)] as const,
);

type Registro = Record<string, unknown>;
type Fila = Record<string, string | number>;

function leer(ruta: string): Registro {
  return JSON.parse(readFileSync(ruta, 'utf8')) as Registro;
}

function registro(valor: unknown, donde: string): Registro {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) {
    throw new Error(`El resumen de la UE esperaba un objeto en ${donde}`);
  }
  return valor as Registro;
}

function texto(valor: unknown, donde: string): string {
  if (typeof valor !== 'string' || !valor) {
    throw new Error(`El resumen de la UE esperaba un texto en ${donde}`);
  }
  return valor;
}

/** Las filas de una tabla del extracto que cumplen el filtro. */
function filas(extracto: Registro, tabla: string, filtro: Record<string, string> = {}): Fila[] {
  const datos = registro(registro(extracto.tablas, 'tablas')[tabla], `tablas.${tabla}`);
  const todas = datos.registros as Fila[];
  return todas.filter((fila) => Object.entries(filtro).every(([clave, valor]) => fila[clave] === valor));
}

/** La única cifra de una tabla que cumple el filtro; si no hay exactamente una, la construcción se detiene. */
function cifra(extracto: Registro, tabla: string, filtro: Record<string, string>): number {
  const halladas = filas(extracto, tabla, filtro);
  const valor = halladas[0]?.valor;
  if (halladas.length !== 1 || typeof valor !== 'number') {
    throw new Error(`El resumen de la UE esperaba una cifra en ${tabla} ${JSON.stringify(filtro)}`);
  }
  return valor;
}

/** Un diccionario código → cifra de una tabla, con el campo que hace de código. */
function porCodigo(extracto: Registro, tabla: string, campo: string, filtro: Record<string, string> = {}) {
  return new Map(filas(extracto, tabla, filtro).map((fila) => [String(fila[campo]), Number(fila.valor)]));
}

function de(mapa: Map<string, number>, clave: string, donde: string): number {
  const valor = mapa.get(clave);
  if (valor === undefined) {
    throw new Error(`El resumen de la UE no encuentra ${clave} en ${donde}`);
  }
  return valor;
}

/** 01 · Las personas ocupadas, su cambio en un año por gran grupo y sus estudios terminados. */
function empleo(extracto: Registro) {
  const ahora = porCodigo(extracto, 'lfsa_egais', 'isco08', { sex: 'T', time: ANIO });
  const antes = porCodigo(extracto, 'lfsa_egais', 'isco08', { sex: 'T', time: ANIO_ANTERIOR });
  const cambio = (codigo: string) => (de(ahora, codigo, 'lfsa_egais') / de(antes, codigo, 'lfsa_egais') - 1) * CIEN;
  const estudios = porCodigo(extracto, 'lfsa_egaed', 'isced11', { time: ANIO });
  const partes = ['ED0-2', 'ED34_44', 'ED35_45', 'ED5-8'].map((codigo) => de(estudios, codigo, 'lfsa_egaed'));
  const suma = partes.reduce((total, valor) => total + valor, 0);
  const [obligatoria = 0, bachillerato = 0, fp = 0, superiores = 0] = partes.map((valor) => (valor / suma) * CIEN);
  return {
    anio: Number(ANIO),
    personas: de(ahora, 'TOTAL', 'lfsa_egais') * MILES,
    variacion: cambio('TOTAL'),
    grupos: GRANDES_GRUPOS.map((codigo) => ({
      codigo,
      personas: de(ahora, `OC${codigo}`, 'lfsa_egais') * MILES,
      variacion: cambio(`OC${codigo}`),
    })),
    estudios: { obligatoria, bachillerato, fp, superiores },
  };
}

/** 02 · Las personas asalariadas, su contrato y su jornada, la temporalidad por edad y cuánto dura el contrato temporal. */
function contratacion(extracto: Registro) {
  const temporales = cifra(extracto, 'lfsa_etpgan', { age: 'Y15-74', time: ANIO });
  const duracion = porCodigo(extracto, 'lfsa_etgadc', 'duration');
  const conocida = DURACIONES.reduce((total, [codigo]) => total + de(duracion, codigo, 'lfsa_etgadc'), 0);
  const tramos = DURACIONES.map(([codigo, desde, hasta]) => ({
    desde,
    hasta,
    parte: (de(duracion, codigo, 'lfsa_etgadc') / conocida) * CIEN,
  }));
  // La mediana, dentro del tramo en que cae: la mitad de los contratos temporales dura menos.
  let acumulado = 0;
  let mediana = 0;
  for (const { desde, hasta, parte } of tramos) {
    if (acumulado + parte >= CIEN / 2) {
      mediana = desde + ((CIEN / 2 - acumulado) / parte) * (hasta - desde);
      break;
    }
    acumulado += parte;
  }
  return {
    asalariados: de(porCodigo(extracto, 'lfsa_eegais', 'isco08'), 'TOTAL', 'lfsa_eegais') * MILES,
    temporales,
    parcial: cifra(extracto, 'lfsa_eppga', { sex: 'T', time: ANIO }),
    edades: [
      { id: '15-24', temporales: cifra(extracto, 'lfsa_etpgan', { age: 'Y15-24', time: ANIO }) },
      { id: '25-54', temporales: cifra(extracto, 'lfsa_etpgan', { age: 'Y25-54', time: ANIO }) },
      { id: '55-64', temporales: cifra(extracto, 'lfsa_etpgan', { age: 'Y55-64', time: ANIO }) },
    ],
    menosDeUnAnio: tramos
      .filter(({ hasta }) => hasta <= MESES_DE_UN_ANIO)
      .reduce((total, { parte }) => total + parte, 0),
    medianaMeses: mediana,
  };
}

/** 03 · El salario medio bruto anual (Encuesta de Estructura Salarial de 2022), por estudios, edad y gran grupo. */
function salarios(extracto: Registro) {
  const anual = (filtro: Record<string, string>) => cifra(extracto, 'earn_ses22_28', filtro);
  const estudios = porCodigo(extracto, 'earn_ses22_30', 'isced11');
  const porGrupo = ['0', ...GRANDES_GRUPOS].map((codigo) => ({
    codigo,
    mujeres:
      (anual({ sex: 'F', isco08: `OC${codigo}`, age: 'TOTAL' }) /
        anual({ sex: 'M', isco08: `OC${codigo}`, age: 'TOTAL' })) *
      CIEN,
  }));
  return {
    anio: 2022,
    media: anual({ sex: 'T', isco08: 'TOTAL', age: 'TOTAL' }),
    estudios: {
      bajos: de(estudios, 'ED0-2', 'earn_ses22_30'),
      medios: de(estudios, 'ED3_4', 'earn_ses22_30'),
      superiores: de(estudios, 'ED5-8', 'earn_ses22_30'),
    },
    edades: [
      { id: 'menos-30', euros: anual({ sex: 'T', isco08: 'TOTAL', age: 'Y_LT30' }) },
      { id: '30-49', euros: anual({ sex: 'T', isco08: 'TOTAL', age: 'Y30-49' }) },
      { id: '50-mas', euros: anual({ sex: 'T', isco08: 'TOTAL', age: 'Y_GE50' }) },
    ],
    grupos: GRANDES_GRUPOS.map((codigo) => ({
      codigo,
      euros: anual({ sex: 'T', isco08: `OC${codigo}`, age: 'TOTAL' }),
    })),
    mujeres: anual({ sex: 'F', isco08: 'TOTAL', age: 'TOTAL' }),
    hombres: anual({ sex: 'M', isco08: 'TOTAL', age: 'TOTAL' }),
    // Salario de las mujeres en % del de los hombres, de menos a más (las que cobran menos, primero).
    porGrupo: porGrupo.sort((a, b) => a.mujeres - b.mujeres),
  };
}

/**
 * 04 · Las tarjetas de Cataluña con lo que publica Eurostat: las ocupaciones (ISCO-08 de dos cifras) con más empleo, y el
 * contrato indefinido por gran grupo, porque la temporalidad no se publica por ocupación detallada.
 */
function ocupaciones(extracto: Registro, nombresEs: Registro, nombresCa: Registro) {
  const empleo = porCodigo(extracto, 'lfsa_egai2d', 'isco08');
  const dos = [...empleo].filter(([codigo]) => /^OC[1-9]\d$/.test(codigo));
  const total = empleo.get('TOTAL') ?? dos.reduce((suma, [, valor]) => suma + valor, 0);
  const destacadas = dos.sort((a, b) => b[1] - a[1]).slice(0, OCUPACIONES_DESTACADAS);
  const temporales = porCodigo(extracto, 'lfsa_etgais', 'isco08');
  const asalariados = porCodigo(extracto, 'lfsa_eegais', 'isco08');
  const indefinidos = (codigo: string) =>
    CIEN - (de(temporales, codigo, 'lfsa_etgais') / de(asalariados, codigo, 'lfsa_eegais')) * CIEN;
  return {
    total: dos.length,
    destacadas: destacadas.map(([codigo, valor]) => ({
      codigo: codigo.slice(2),
      es: texto(nombresEs[codigo.slice(2)], `isco08_es.${codigo}`),
      ca: texto(nombresCa[codigo.slice(2)], `catalan.grupos.${codigo}`),
      parte: (valor / total) * CIEN,
    })),
    indefinidos: indefinidos('TOTAL'),
    indefinidosPorGrupo: GRANDES_GRUPOS.map((codigo) => ({ codigo, indefinidos: indefinidos(`OC${codigo}`) })),
  };
}

/** 07 · Cuántas ocupaciones (ISCO-08 de cuatro cifras) de cada gran grupo hay en cada nivel del índice de la OIT. */
function exposicion(oit: Registro, nombresEs: Registro, nombresCa: Registro) {
  const grupos = new Map<string, { niveles: number[]; ocupaciones: Fila[] }>(
    GRANDES_GRUPOS.map((codigo) => [codigo, { niveles: [0, 0, 0, 0, 0], ocupaciones: [] }]),
  );
  for (const [codigo, ocupacion] of Object.entries(registro(oit.ocupaciones, 'oit.ocupaciones'))) {
    const gradiente = registro(ocupacion, `oit.${codigo}`).gradiente;
    const nivel = typeof gradiente === 'string' ? NIVEL_OIT[gradiente] : undefined;
    const grupo = grupos.get(codigo[0] ?? '');
    if (nivel === undefined || !grupo) {
      continue;
    }
    grupo.niveles[nivel - 1] = (grupo.niveles[nivel - 1] ?? 0) + 1;
    grupo.ocupaciones.push({
      codigo,
      nivel,
      es: texto(nombresEs[codigo], `isco08_es.${codigo}`),
      ca: texto(nombresCa[codigo], `catalan.grupos.${codigo}`),
    });
  }
  return {
    grupos: [...grupos].map(([codigo, { niveles, ocupaciones: lista }]) => ({
      codigo,
      grupos: lista.length,
      altos: (niveles[3] ?? 0) + (niveles[4] ?? 0),
      niveles,
      ocupaciones: lista.sort((a, b) => String(a.codigo).localeCompare(String(b.codigo))),
    })),
  };
}

/** 08 · La tasa de empleo de mujeres y hombres y las mujeres de cada 100 personas ocupadas en cada gran grupo. */
function brecha(extracto: Registro) {
  const mujeres = porCodigo(extracto, 'lfsa_egais', 'isco08', { sex: 'F', time: ANIO });
  const todas = porCodigo(extracto, 'lfsa_egais', 'isco08', { sex: 'T', time: ANIO });
  return {
    empleoMujeres: cifra(extracto, 'lfsi_emp_a', { sex: 'F', time: ANIO }),
    empleoHombres: cifra(extracto, 'lfsi_emp_a', { sex: 'M', time: ANIO }),
    grupos: GRANDES_GRUPOS.map((codigo) => ({
      codigo,
      mujeres: (de(mujeres, `OC${codigo}`, 'lfsa_egais') / de(todas, `OC${codigo}`, 'lfsa_egais')) * CIEN,
    })),
  };
}

/** El resumen completo: el extracto de Eurostat y, del paquete de datos, el índice de la OIT y los nombres de la ISCO-08. */
export function resumirTrabajoUe(carpeta: string) {
  const extracto = leer(EXTRACTO);
  const nombresEs = registro(leer(join(carpeta, 'clasificaciones.json')).isco08_es, 'clasificaciones.isco08_es');
  const nombresCa = registro(leer(join(carpeta, 'catalan.json')).grupos, 'catalan.grupos');
  return {
    empleo: empleo(extracto),
    contratacion: contratacion(extracto),
    salarios: salarios(extracto),
    paro: paroPorEstudios('ue'),
    tasaDeEmpleo: tasaDeEmpleo('ue'),
    personas: personasConEmpleoYEnParo('ue'),
    ocupaciones: ocupaciones(extracto, nombresEs, nombresCa),
    exposicion: exposicion(leer(join(carpeta, 'oit.json')), nombresEs, nombresCa),
    brecha: brecha(extracto),
  };
}

/** Deja el resumen en datos-globales-ue.html, en su contenedor; sin el contenedor, la construcción se detiene. */
export function prepararResumenTrabajoUe(web: string, carpeta: string): void {
  const pagina = join(web, 'datos-globales-ue.html');
  const html = readFileSync(pagina, 'utf8');
  if (!html.includes(MARCA)) {
    throw new Error('Falta el contenedor del resumen del trabajo de la UE');
  }
  const resumen = JSON.stringify(resumirTrabajoUe(carpeta))
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026');
  writeFileSync(
    pagina,
    html.replace(MARCA, () => `<template data-resumen-ue>${resumen}</template>`),
  );
}
