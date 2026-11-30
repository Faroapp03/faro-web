/**
 * El resumen del trabajo en Cataluña que enseña «Datos globales»: empleo, contratación, mujeres y hombres por grupo de
 * ocupación, salarios y exposición. Sale del paquete de datos (`datos/`) en cada construcción, igual que el recuento de
 * cursos, y viaja dentro de datos-globales.html. Solo lleva totales y grandes grupos: ninguna ocupación concreta.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tasaDeEmpleo } from './empleo-desde-2015.ts';
import { paroPorEstudios } from './paro-estudios.ts';
import { personasConEmpleoYEnParo } from './personas-desde-2015.ts';

const MARCA = '<template data-resumen-trabajo></template>';
/** Los grandes grupos de la CNO-11 que se enseñan; el 0 (ocupaciones militares) no publica variación ni reparto. */
const GRANDES_GRUPOS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
/** Los dos niveles más altos de los cinco del estudio de exposición. */
const NIVEL_ALTO = 4;
const CIEN = 100;

/** Los niveles de estudios de la Encuesta de Estructura Salarial, de menos a más, con el nombre que publica el INE. */
const ESTUDIOS: readonly (readonly [string, string])[] = [
  ['primaria', 'Educación primaria'],
  ['secundaria-primera', 'Primera etapa de Educación Secundaria y similar'],
  ['secundaria-segunda', 'Educación secundaria segunda etapa'],
  ['fp-superior', 'Enseñanzas de Formación Profesional de Grado Superior y similares'],
  ['grado', 'Grado (240 ETCS), Diplomatura, Ingeniería Técnica y similares'],
  ['master', 'Grado (más de 240 ECTS), Licenciatura, Ingeniería, Máster, Doctorado'],
];

/** Los tramos de edad de la Encuesta de Estructura Salarial, de menos a más. */
const EDADES: readonly (readonly [string, string])[] = [
  ['menos-25', 'Menos de 25 años'],
  ['25-34', 'De 25 a 34 años'],
  ['35-44', 'De 35 a 44 años'],
  ['45-54', 'De 45 a 54 años'],
  ['55-mas', '55 y más años'],
];
/** Cuántas ocupaciones con más contratos se enseñan. */
const OCUPACIONES_DESTACADAS = 6;
/** Cuántos niveles de exposición tiene el estudio. */
const NIVELES_DE_EXPOSICION = 5;
/** Los niveles de exposición del estudio, del 1 al 5. */
const NIVELES: readonly number[] = Array.from({ length: NIVELES_DE_EXPOSICION }, (_, posicion) => posicion + 1);

type Registro = Record<string, unknown>;

function leer(carpeta: string, nombre: string): Registro {
  return JSON.parse(readFileSync(join(carpeta, nombre), 'utf8')) as Registro;
}

/** Un campo que el resumen necesita: si falta o no es del tipo esperado, la construcción se detiene y lo dice. */
function numero(valor: unknown, donde: string): number {
  if (typeof valor !== 'number' || !Number.isFinite(valor)) {
    throw new Error(`El resumen del trabajo esperaba un número en ${donde}`);
  }
  return valor;
}

function texto(valor: unknown, donde: string): string {
  if (typeof valor !== 'string' || !valor) {
    throw new Error(`El resumen del trabajo esperaba un texto en ${donde}`);
  }
  return valor;
}

function registro(valor: unknown, donde: string): Registro {
  if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) {
    throw new Error(`El resumen del trabajo esperaba un registro en ${donde}`);
  }
  return valor as Registro;
}

/** Personas ocupadas por gran grupo y su variación anual (EPA, media de cuatro trimestres). */
function empleo(mercado: Registro) {
  const datos = registro(mercado.empleo, 'mercado.empleo');
  const grupos = registro(datos.grandes_grupos, 'mercado.empleo.grandes_grupos');
  const trimestres = datos.trimestres;
  if (!Array.isArray(trimestres) || !trimestres.length) {
    throw new Error('El resumen del trabajo esperaba los trimestres de la EPA');
  }
  const total = registro(grupos.total, 'mercado.empleo.grandes_grupos.total');
  return {
    periodo: texto(trimestres.at(-1), 'mercado.empleo.trimestres'),
    personas: numero(total.personas, 'empleo.total.personas'),
    variacion: numero(total.variacion_pct, 'empleo.total.variacion_pct'),
    grupos: GRANDES_GRUPOS.map((codigo) => {
      const grupo = registro(grupos[codigo], `mercado.empleo.grandes_grupos.${codigo}`);
      return {
        codigo,
        personas: numero(grupo.personas, `empleo.${codigo}.personas`),
        variacion: numero(grupo.variacion_pct, `empleo.${codigo}.variacion_pct`),
      };
    }),
  };
}

/**
 * Contratos firmados en doce meses (Observatori del Treball), con su periodo como «AAAA-MM/AAAA-MM» y el número de
 * ocupaciones (CNO-11 de cuatro cifras) en las que se firmó alguno.
 */
function contratacion(observatori: Registro) {
  const total = registro(registro(observatori.cataluna, 'observatori.cataluna').total, 'observatori.cataluna.total');
  const cno4 = registro(registro(observatori.cataluna, 'observatori.cataluna').cno4, 'observatori.cataluna.cno4');
  const conContratos = Object.entries(cno4).filter(([codigo, dato]) => {
    const { contratos } = registro(dato, `observatori.cno4.${codigo}`);
    return typeof contratos === 'number' && contratos > 0;
  }).length;
  const periodo = texto(registro(observatori.vigencia, 'observatori.vigencia').periodo, 'observatori.vigencia.periodo');
  if (!/^\d{4}-\d{2}\/\d{4}-\d{2}$/.test(periodo)) {
    throw new Error(`El resumen del trabajo no reconoce el periodo de contratación «${periodo}»`);
  }
  return {
    periodo,
    contratos: numero(total.contratos, 'contratos'),
    personas: numero(total.personas_contratadas, 'personas_contratadas'),
    variacion: numero(total.variacion_personas_contratadas, 'variacion_personas_contratadas'),
    porPersona: numero(total.contratos_por_persona, 'contratos_por_persona'),
    indefinidos: numero(total.pct_indefinidos, 'pct_indefinidos'),
    parcial: numero(total.pct_parcial, 'pct_parcial'),
    diasTemporales: numero(total.duracion_media_temporales_dias, 'duracion_media_temporales_dias'),
    demandantes: numero(total.demandantes_no_ocupados_12m, 'demandantes_no_ocupados_12m'),
    ocupacionesConContratos: conContratos,
  };
}

/**
 * Mujeres de cada 100 personas ocupadas, por gran grupo. El Idescat publica el dato por subgrupos de dos cifras: el del
 * gran grupo es su media ponderada por las personas ocupadas, un cálculo de Faro que la página rotula como tal.
 */
function mujeres(ocupados: Registro) {
  const anios = ocupados.anios;
  if (!Array.isArray(anios) || !anios.length) {
    throw new Error('El resumen del trabajo esperaba los años del Idescat');
  }
  const anio = texto(anios.at(-1), 'ocupados.anios');
  const subgrupos = registro(ocupados.cataluna_cno2, 'ocupados.cataluna_cno2');
  const sumas = new Map<string, { personas: number; mujeres: number }>();
  for (const [codigo, serie] of Object.entries(subgrupos)) {
    const dato = registro(serie, `ocupados.cataluna_cno2.${codigo}`)[anio] as Registro | undefined;
    if (!/^\d\d$/.test(codigo) || typeof dato?.ocupados !== 'number' || typeof dato.pct_mujeres !== 'number') {
      continue;
    }
    const suma = sumas.get(codigo[0] ?? '') ?? { personas: 0, mujeres: 0 };
    suma.personas += dato.ocupados;
    suma.mujeres += (dato.ocupados * dato.pct_mujeres) / CIEN;
    sumas.set(codigo[0] ?? '', suma);
  }
  const total = registro(registro(subgrupos.total, 'ocupados.cataluna_cno2.total')[anio], `ocupados.total.${anio}`);
  return {
    anio: Number(anio),
    total: numero(total.pct_mujeres, 'ocupados.total.pct_mujeres'),
    grupos: GRANDES_GRUPOS.map((codigo) => {
      const suma = sumas.get(codigo);
      if (!suma?.personas) {
        throw new Error(`El resumen del trabajo no tiene personas ocupadas del gran grupo ${codigo}`);
      }
      return { codigo, mujeres: (suma.mujeres / suma.personas) * CIEN };
    }),
  };
}

/** Salario medio bruto anual de mujeres y hombres (España) y la menor y la mayor brecha entre sus grupos de ocupación. */
function salarios(mercado: Registro) {
  const datos = registro(mercado.salarios, 'mercado.salarios');
  const todas = registro(datos.todas, 'mercado.salarios.todas');
  const porGrupo = Object.entries(registro(datos.grupos, 'mercado.salarios.grupos')).flatMap(([codigo, grupo]) => {
    const { mujeres: m, hombres: h } = registro(grupo, `salarios.${codigo}`);
    return typeof m === 'number' && typeof h === 'number' && h > 0 ? [{ codigo, brecha: (1 - m / h) * CIEN }] : [];
  });
  const brechas = porGrupo.map(({ brecha }) => brecha);
  if (!brechas.length) {
    throw new Error('El resumen del trabajo no tiene salarios por sexo en ningún grupo');
  }
  return {
    anio: Number(texto(String(datos.anio), 'mercado.salarios.anio')),
    mujeres: numero(todas.mujeres, 'salarios.todas.mujeres'),
    hombres: numero(todas.hombres, 'salarios.todas.hombres'),
    brechaMenor: Math.min(...brechas),
    brechaMayor: Math.max(...brechas),
    grupos: brechas.length,
    porGrupo: porGrupo.sort((a, b) => b.brecha - a.brecha),
  };
}

/** Salario medio bruto anual según los estudios terminados (Cataluña). */
function estudios(salariosDeCataluna: Registro) {
  const total = registro(
    registro(salariosDeCataluna.grandes_grupos, 'salarios.grandes_grupos').total,
    'salarios.grandes_grupos.total',
  );
  const porEstudios = registro(total.estudios, 'salarios.grandes_grupos.total.estudios');
  const porEdad = registro(total.edad, 'salarios.grandes_grupos.total.edad');
  const grupos = registro(salariosDeCataluna.grandes_grupos, 'salarios.grandes_grupos');
  return {
    anio: numero(salariosDeCataluna.anio, 'salarios.anio'),
    media: numero(total.total, 'salarios.total'),
    niveles: ESTUDIOS.map(([id, nombre]) => ({
      id,
      euros: numero(porEstudios[nombre], `salarios.estudios.«${nombre}»`),
    })),
    edades: EDADES.map(([id, nombre]) => ({ id, euros: numero(porEdad[nombre], `salarios.edad.«${nombre}»`) })),
    grupos: GRANDES_GRUPOS.flatMap((codigo) => {
      const grupo = grupos[codigo] as Registro | undefined;
      return typeof grupo?.total === 'number' ? [{ codigo, euros: grupo.total }] : [];
    }),
  };
}

/**
 * Cuántos grupos de ocupación (CNO-11 de tres cifras) de cada gran grupo hay en cada nivel de exposición, y el reparto
 * por sexo. Cada gran grupo lleva también sus ocupaciones, con su nivel y su nombre en castellano y en catalán, para
 * que la página diga cuáles hay detrás de cada color.
 */
function exposicion(cambra: Registro, clasificaciones: Registro, catalan: Registro) {
  const genero = registro(cambra.genero, 'exposicion-cambra.genero');
  const nombresEs = registro(clasificaciones.cno11, 'clasificaciones.cno11');
  const nombresCa = registro(catalan.grupos_cno11, 'catalan.grupos_cno11');
  type Cuenta = {
    grupos: number;
    altos: number;
    niveles: number[];
    ocupaciones: { codigo: string; nivel: number; es: string; ca: string }[];
  };
  const vacia = (): Cuenta => ({ grupos: 0, altos: 0, niveles: NIVELES.map(() => 0), ocupaciones: [] });
  const cuenta = new Map<string, Cuenta>();
  for (const [codigo, grupo] of Object.entries(
    registro(cambra.ocupaciones_cno3, 'exposicion-cambra.ocupaciones_cno3'),
  )) {
    const nivel = numero(registro(grupo, `exposicion-cambra.${codigo}`).nivel, `exposicion-cambra.${codigo}.nivel`);
    if (!NIVELES.includes(nivel)) {
      throw new Error(`El nivel de exposición de ${codigo} no está entre 1 y 5: ${nivel}`);
    }
    const suma = cuenta.get(codigo[0] ?? '') ?? vacia();
    suma.grupos += 1;
    suma.altos += nivel >= NIVEL_ALTO ? 1 : 0;
    suma.niveles[nivel - 1] = (suma.niveles[nivel - 1] ?? 0) + 1;
    suma.ocupaciones.push({
      codigo,
      nivel,
      es: texto(registro(nombresEs[codigo], `clasificaciones.cno11.${codigo}`).titulo, `cno11.${codigo}.titulo`),
      ca: texto(nombresCa[codigo], `catalan.grupos_cno11.${codigo}`),
    });
    cuenta.set(codigo[0] ?? '', suma);
  }
  return {
    mujeres: numero(genero.mujeres_exposicion_media_o_alta, 'genero.mujeres_exposicion_media_o_alta'),
    hombres: numero(genero.hombres_exposicion_media_o_alta, 'genero.hombres_exposicion_media_o_alta'),
    grupos: GRANDES_GRUPOS.map((codigo) => {
      const { ocupaciones, ...resto } = cuenta.get(codigo) ?? vacia();
      return { codigo, ...resto, ocupaciones: ocupaciones.sort((a, b) => a.codigo.localeCompare(b.codigo)) };
    }),
  };
}

/** Las ocupaciones (CNO-11 de cuatro cifras) que más contratos firmaron, con su nombre en castellano y en catalán. */
function ocupaciones(observatori: Registro, clasificaciones: Registro, catalan: Registro) {
  const total = numero(
    registro(registro(observatori.cataluna, 'observatori.cataluna').total, 'observatori.cataluna.total').contratos,
    'contratos',
  );
  const cno4 = registro(registro(observatori.cataluna, 'observatori.cataluna').cno4, 'observatori.cataluna.cno4');
  const nombresEs = registro(clasificaciones.cno11, 'clasificaciones.cno11');
  const nombresCa = registro(catalan.grupos_cno11, 'catalan.grupos_cno11');
  const filas = Object.entries(cno4).flatMap(([codigo, dato]) => {
    const { contratos, pct_indefinidos: indefinidos } = registro(dato, `observatori.cno4.${codigo}`);
    return typeof contratos === 'number' && typeof indefinidos === 'number' ? [{ codigo, contratos, indefinidos }] : [];
  });
  return filas
    .sort((a, b) => b.contratos - a.contratos)
    .slice(0, OCUPACIONES_DESTACADAS)
    .map(({ codigo, contratos, indefinidos }) => ({
      codigo,
      es: texto(registro(nombresEs[codigo], `clasificaciones.cno11.${codigo}`).titulo, `cno11.${codigo}.titulo`),
      ca: texto(nombresCa[codigo], `catalan.grupos_cno11.${codigo}`),
      contratos,
      parte: (contratos / total) * CIEN,
      indefinidos,
    }));
}

/** Los estudios terminados de las personas ocupadas en Cataluña (Censo de 2021), de cada 100. */
function estudiosDeQuienTrabaja(censo: Registro) {
  const estudios = registro(registro(censo.perfil_cataluna, 'censo.perfil_cataluna').estudios, 'censo.estudios');
  const parte = (clave: string) => numero(estudios[clave], `censo.estudios.${clave}`);
  return {
    obligatoria: parte('hasta_secundaria_obligatoria'),
    bachillerato: parte('bachillerato') + parte('postsecundaria_no_superior'),
    fp: parte('fp_grado_medio') + parte('fp_grado_superior'),
    universitarios: parte('universitarios'),
  };
}

/** El resumen completo, a partir de la carpeta del paquete de datos. */
export function resumirTrabajo(carpeta: string) {
  const mercado = leer(carpeta, 'mercado.json');
  const observatori = leer(carpeta, 'observatori.json');
  return {
    empleo: empleo(mercado),
    contratacion: contratacion(observatori),
    paro: paroPorEstudios('cataluna'),
    tasaDeEmpleo: tasaDeEmpleo('cataluna'),
    personas: personasConEmpleoYEnParo('cataluna'),
    ocupaciones: ocupaciones(observatori, leer(carpeta, 'clasificaciones.json'), leer(carpeta, 'catalan.json')),
    estudiosOcupados: estudiosDeQuienTrabaja(leer(carpeta, 'censo.json')),
    mujeres: mujeres(leer(carpeta, 'ocupados.json')),
    salarios: salarios(mercado),
    estudios: estudios(leer(carpeta, 'salarios.json')),
    exposicion: exposicion(
      leer(carpeta, 'exposicion-cambra.json'),
      leer(carpeta, 'clasificaciones.json'),
      leer(carpeta, 'catalan.json'),
    ),
  };
}

/** Deja el resumen en datos-globales.html, en su contenedor; sin el contenedor, la construcción se detiene. */
export function prepararResumenTrabajo(web: string, carpeta: string): void {
  const pagina = join(web, 'datos-globales.html');
  const html = readFileSync(pagina, 'utf8');
  if (!html.includes(MARCA)) {
    throw new Error('Falta el contenedor del resumen del trabajo del dossier');
  }
  const resumen = JSON.stringify(resumirTrabajo(carpeta))
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026');
  writeFileSync(
    pagina,
    html.replace(MARCA, () => `<template data-resumen-trabajo>${resumen}</template>`),
  );
}
