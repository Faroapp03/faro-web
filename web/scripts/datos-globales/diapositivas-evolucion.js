// El capítulo 04, «¿Mejora el empleo?», el mismo en Cataluña (diapositivas.js) y en la UE (diapositivas-ue.js), todo
// con Eurostat: la tasa de empleo en una línea, las personas con empleo y en paro antes y ahora, y el paro según los
// estudios.
import { crear } from '../dom.js';
import { numeroEscrito } from './cifras.js';
import { MARGEN, pct, t } from './diapositivas-piezas.js';
import { conTexto } from './ficha.js';
import { columnas, rosquillas } from './graficos-diapositiva.js';
import { lineas } from './graficos-lineas.js';
import { miles } from './trabajo.js';

/**
 * @import { Parte } from '../textos.js'
 * @import { Diapositiva, Prueba } from './diapositivas-piezas.js'
 * @import { Paro, Personas, TasaDeEmpleo } from './trabajo.js'
 */

/** El año de la pandemia, que la línea de la tasa de empleo señala si en él el empleo cayó. */
const ANIO_DE_LA_PANDEMIA = 2020;
/** Los años de una década: si la serie los abarca, la respuesta dice «la última década». */
const UNA_DECADA = 10;
/** Cada cuántos puntos va una línea guía en la escala de la tasa de empleo. */
const PASO_DE_LA_ESCALA = 10;
/** Desde cuántas personas se escriben en millones, y desde cuántas con un solo decimal. */
const MILLON_DE_PERSONAS = 1_000_000;
const DIEZ_MILLONES = 10_000_000;
/** El signo de una diferencia según Math.sign. */
const SIGNOS = Object.freeze({ 1: '+', '-1': '−', 0: '' });

/** Una cantidad de personas, corta y válida en los dos idiomas: «3,91 M», «189,3 M», «703.100». @param {number} valor */
function personasCortas(valor) {
  if (valor >= DIEZ_MILLONES) {
    return `${numeroEscrito(valor / MILLON_DE_PERSONAS, 1)} M`;
  }
  return valor >= MILLON_DE_PERSONAS ? `${numeroEscrito(valor / MILLON_DE_PERSONAS, 2)} M` : miles(valor);
}

/** Una diferencia de personas, con su signo: «+833.100 personas», «−7,8 millones de personas». @param {number} valor */
function diferenciaDePersonas(valor) {
  const signo = /** @type {Readonly<Record<string, string>>} */ (SIGNOS)[String(Math.sign(valor))] ?? '';
  const absoluta = Math.abs(valor);
  return absoluta >= MILLON_DE_PERSONAS
    ? t('evolucion.antes.millones', { cifra: `${signo}${numeroEscrito(absoluta / MILLON_DE_PERSONAS, 1)}` })
    : t('evolucion.antes.personas', { cifra: `${signo}${miles(absoluta)}` });
}

/**
 * 04 · La tarjeta «antes y ahora», la misma en Cataluña y en la UE (Eurostat, de 15 a 74 años): las personas con empleo
 * y las personas en paro el primer y el último año, cada una con su escala desde cero, y la diferencia en personas.
 * @param {Personas} personas @param {Parte} fuente @returns {Prueba}
 */
export function pruebaAntesYAhora({ anios, empleo, paro }, fuente) {
  const [desde = 0, hasta = 0] = [anios[0], anios.at(-1)];
  const extremos = (/** @type {number[]} */ serie) =>
    /** @type {[number, number]} */ ([serie[0] ?? 0, serie.at(-1) ?? 0]);
  const grupo = (/** @type {string} */ clave, /** @type {number[]} */ serie, /** @type {string} */ tono) => {
    const [antes, ahora] = extremos(serie);
    return crear(
      'div',
      { className: 'dg-antes-ahora-grupo' },
      conTexto('p', { className: 'dg-diapo-subtitulo' }, t(`evolucion.antes.${clave}`)),
      columnas(
        [
          { etiqueta: String(desde), valor: antes, tono: 'resto' },
          { etiqueta: String(hasta), valor: ahora, tono },
        ],
        personasCortas,
      ),
      conTexto('p', { className: `dg-antes-ahora-diferencia dg-g-${tono}` }, diferenciaDePersonas(ahora - antes)),
    );
  };
  const [empleoAntes, empleoAhora] = extremos(empleo);
  const [paroAntes, paroAhora] = extremos(paro);
  const variante = `${empleoAhora >= empleoAntes ? 'mas' : 'menos'}-${paroAhora <= paroAntes ? 'menos' : 'mas'}`;
  return {
    titulo: t(`evolucion.antes.titulo.${variante}`, { desde: String(desde) }),
    grafico: crear(
      'div',
      { className: 'dg-antes-ahora' },
      grupo('empleo', empleo, 'propio'),
      grupo('paro', paro, 'gris'),
    ),
    lectura: t('evolucion.antes.lectura'),
    fuente,
  };
}

/**
 * 04 · La tarjeta del paro según los estudios, la misma en Cataluña y en la UE (Eurostat, de 15 a 74 años): un anillo
 * por nivel de estudios, cada uno sobre su propio 100 (las personas que trabajan o buscan empleo con esos estudios). Si
 * el paro baja con cada nivel, el título lo dice; si no, solo nombra lo que enseña.
 * @param {Paro} paro @param {Parte} fuente @returns {Prueba}
 */
export function pruebaDelParo({ anio, basicos, medios, superiores }, fuente) {
  const bajaConLosEstudios = basicos - medios >= MARGEN && medios - superiores >= MARGEN;
  return {
    titulo: t(`evolucion.paro.titulo.${bajaConLosEstudios ? 'estudios' : 'neutro'}`),
    grafico: rosquillas(
      [
        { etiqueta: t('evolucion.paro.basicos'), valor: basicos, tono: 'gris' },
        { etiqueta: t('evolucion.paro.medios'), valor: medios, tono: 'gris' },
        { etiqueta: t('evolucion.paro.superiores'), valor: superiores, tono: 'propio' },
      ],
      pct,
      { cuenta: t('evolucion.paro.de100') },
    ),
    lectura: t('evolucion.paro.lectura', { anio: String(anio) }),
    fuente,
  };
}

/** Qué dice la respuesta según el último año: el máximo de la serie, sube, baja o se mantiene. */
function respuestaDelEmpleo(
  /** @type {number} */ ultima,
  /** @type {number} */ anterior,
  /** @type {boolean} */ esMaximo,
) {
  if (ultima > anterior) {
    return esMaximo ? 'maximo' : 'sube';
  }
  return ultima < anterior ? 'baja' : 'igual';
}

/** La escala de diez en diez que abarca una serie de tasas. @param {number[]} tasas */
function escalaDeDiez(tasas) {
  const minimo = Math.floor(Math.min(...tasas) / PASO_DE_LA_ESCALA) * PASO_DE_LA_ESCALA;
  const maximo = Math.ceil(Math.max(...tasas) / PASO_DE_LA_ESCALA) * PASO_DE_LA_ESCALA;
  const marcas = Array.from(
    { length: (maximo - minimo) / PASO_DE_LA_ESCALA + 1 },
    (_, i) => minimo + i * PASO_DE_LA_ESCALA,
  );
  return { minimo, maximo, marcas };
}

/**
 * La línea de la tasa de empleo, con su escala de diez en diez, la cifra del primer y del último año, y dos notas: la
 * pandemia (si el empleo cayó ese año) y el máximo (si el último año lo es).
 * @param {TasaDeEmpleo} tasaDeEmpleo @param {Parte} serie
 * @param {{pandemia: number | null, esMaximo: boolean}} notas la posición de la pandemia, o null si no se señala
 */
function lineaDeLaTasa({ anios, tasas }, serie, { pandemia, esMaximo }) {
  return lineas({
    marcas: anios.map(String),
    series: [{ nombre: serie, valores: tasas, tono: 'propio', rotular: 'extremos' }],
    escribir: pct,
    nombre: serie,
    escala: escalaDeDiez(tasas),
    area: true,
    leyenda: false,
    notas: [
      ...(pandemia === null ? [] : [{ indice: pandemia, texto: t('evolucion.empleo10.pandemia') }]),
      ...(esMaximo ? [{ indice: anios.length - 1, texto: t('evolucion.empleo10.maximo'), encima: true }] : []),
    ],
  });
}

/**
 * 04 · ¿Mejora el empleo? La misma diapositiva en Cataluña y en la UE, toda con Eurostat. La respuesta es la tasa de
 * empleo de 20 a 64 años desde 2015 (lineaDeLaTasa). Las tarjetas: las personas con empleo y en paro, antes y ahora, y
 * el paro según los estudios.
 * @param {{tasaDeEmpleo: TasaDeEmpleo, personas: Personas, paro: Paro}} resumen @returns {Diapositiva}
 */
export function diapositivaDeEvolucion({ tasaDeEmpleo: { anios, tasas }, personas, paro }) {
  const fuente = t('fuente.eurostat');
  const ultima = tasas.at(-1) ?? 0;
  const esMaximo = ultima >= Math.max(...tasas);
  const pandemia = anios.indexOf(ANIO_DE_LA_PANDEMIA);
  const caidas = tasas.flatMap((tasa, i) => (i > 0 && tasa < (tasas[i - 1] ?? tasa) ? [i] : []));
  const cayoEnLaPandemia = caidas.includes(pandemia);
  const serie = t('evolucion.empleo10.serie');
  const tramo = (anios.at(-1) ?? 0) - (anios[0] ?? 0);
  const valores = {
    anio: String(anios.at(-1)),
    anos: String(tramo),
    cifra: numeroEscrito(ultima, 0),
    antes: numeroEscrito(tasas[0] ?? 0, 0),
    desde: String(anios[0]),
  };
  const como = respuestaDelEmpleo(ultima, tasas.at(-2) ?? ultima, esMaximo);
  return {
    id: 'evolucion',
    tema: t('evolucion.tema'),
    respuesta: t(
      `evolucion.empleo10.respuesta.${como}${como === 'maximo' && tramo === UNA_DECADA ? '.decada' : ''}`,
      valores,
    ),
    explicacion: t(
      `evolucion.empleo10.explicacion${cayoEnLaPandemia && caidas.length === 1 ? '.pandemia' : ''}`,
      valores,
    ),
    principal: {
      titulo: serie,
      grafico: lineaDeLaTasa({ anios, tasas }, serie, { pandemia: cayoEnLaPandemia ? pandemia : null, esMaximo }),
    },
    fuente,
    pruebas: [pruebaAntesYAhora(personas, fuente), pruebaDelParo(paro, fuente)],
  };
}
