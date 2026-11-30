// El capítulo 08 de «Datos globales · Unión Europea» (diapositivas-ue.js), la brecha de género con Eurostat: mujeres
// frente a hombres en el empleo, en el uso de la IA y en el salario, y cómo se reparten en los grandes grupos. Eurostat
// no publica la exposición por sexo: la primera fila es el empleo.
import { numeroEscrito } from './cifras.js';
import {
  CIEN,
  comoEstanEllas,
  DIRECCION,
  eurosUe,
  GRUPOS_CON_MAS_BRECHA,
  HOMBRES,
  MUJERES,
  pct,
  pct0,
  t,
  u,
  ultimoUe,
} from './diapositivas-piezas.js';
import { cuadroSinoptico, partesDeCien, reparto } from './graficos-diapositiva.js';
import { nombreDelGrupo } from './trabajo.js';

/**
 * @import { DatosGlobales } from './datos.js'
 * @import { Parte } from '../textos.js'
 * @import { Prueba } from './diapositivas-piezas.js'
 * @import { ResumenUe } from './diapositivas-ue.js'
 * @typedef {{clave: string, propia?: boolean, mujeres: number, hombres: number, escribir: (v: number) => string,
 * diferencia?: string}} FilaDeLaBrecha
 */

/**
 * Una fila del cuadro, vista desde las mujeres; las propias de la UE (`propia`) llevan sus textos.
 * @param {FilaDeLaBrecha} fila @param {Parte} fuente
 */
function filaDeLaBrecha({ clave, propia, mujeres, hombres, escribir, diferencia }, fuente) {
  const ellas = comoEstanEllas(mujeres, hombres);
  const texto = propia ? u : t;
  return {
    indicador: texto(`brecha.fila.${clave}`),
    ambito: fuente,
    mujeres,
    hombres,
    escribir,
    diferencia: diferencia ?? t('brecha.puntos', { cifra: numeroEscrito(Math.abs(mujeres - hombres)) }),
    lectura: ellas === 'igual' ? t('brecha.lectura.igual') : texto(`brecha.lectura.${clave}.${ellas}`),
  };
}

/** La tarjeta del reparto: la parte de mujeres en cada gran grupo, de más a menos. @param {ResumenUe['brecha']} b @param {Parte} fuente @returns {Prueba} */
function pruebaDelReparto(b, fuente) {
  const direccion = b.grupos.find(({ codigo }) => codigo === DIRECCION);
  return {
    titulo: t('brecha.reparto.titulo', { cifra: numeroEscrito(direccion?.mujeres ?? 0, 0) }),
    grafico: reparto(
      [...b.grupos]
        .sort((a, c) => c.mujeres - a.mujeres)
        .map(({ codigo, mujeres }) => ({ etiqueta: nombreDelGrupo(codigo), mujeres })),
      pct0,
      { mujeres: MUJERES, hombres: HOMBRES },
    ),
    lectura: t('brecha.reparto.lectura'),
    fuente,
  };
}

/**
 * La tarjeta del salario: lo que cobran ellas de cada 100 que cobran ellos, en los grupos de más brecha.
 * @param {ResumenUe['salarios']} s @param {Parte} fuente @returns {Prueba}
 */
function pruebaDelSalario(s, fuente) {
  const mayores = s.porGrupo.filter(({ mujeres }) => mujeres < CIEN).slice(0, GRUPOS_CON_MAS_BRECHA);
  return {
    titulo: t('brecha.salario.titulo', { maximo: pct0(CIEN - (mayores[0]?.mujeres ?? CIEN)) }),
    grafico: partesDeCien(
      mayores.map(({ codigo, mujeres }) => ({ etiqueta: nombreDelGrupo(codigo), valor: mujeres })),
      pct0,
      { parte: t('brecha.salario.parte'), resto: t('brecha.salario.resto') },
    ),
    lectura: u('brecha.salario.lectura', { n: mayores.length }),
    fuente,
  };
}

/** 08 · ¿Existe brecha de género? @param {DatosGlobales} datos @param {ResumenUe} r */
export function brecha(datos, { brecha: b, salarios: s }) {
  const fuente = t('fuente.eurostat');
  const usanM = ultimoUe(datos, 'mujeres-ia-generativa');
  const usanH = ultimoUe(datos, 'hombres-ia-generativa');
  const trabajoM = ultimoUe(datos, 'mujeres-ia-generativa-trabajo');
  const trabajoH = ultimoUe(datos, 'hombres-ia-generativa-trabajo');
  if (!usanM || !usanH || !trabajoM || !trabajoH) {
    return null;
  }
  const brechaSalarial = (1 - s.mujeres / s.hombres) * CIEN;
  const existe = b.empleoMujeres < b.empleoHombres && usanM.valor < usanH.valor && s.mujeres < s.hombres;
  const filas = [
    { clave: 'empleo', propia: true, mujeres: b.empleoMujeres, hombres: b.empleoHombres, escribir: pct },
    { clave: 'usan', mujeres: usanM.valor, hombres: usanH.valor, escribir: pct },
    { clave: 'trabajo', mujeres: trabajoM.valor, hombres: trabajoH.valor, escribir: pct },
    {
      clave: 'salario',
      propia: true,
      mujeres: s.mujeres,
      hombres: s.hombres,
      escribir: eurosUe,
      diferencia: pct(brechaSalarial),
    },
  ].map((fila) => filaDeLaBrecha(fila, fuente));
  return {
    id: 'brecha',
    tema: t('brecha.tema'),
    respuesta: existe ? u('brecha.respuesta') : t('brecha.respuesta.neutra'),
    explicacion: u('brecha.explicacion', {
      empleoM: numeroEscrito(b.empleoMujeres, 0),
      empleoH: numeroEscrito(b.empleoHombres, 0),
      usan: numeroEscrito(usanM.valor),
      usanH: numeroEscrito(usanH.valor),
      salario: pct(brechaSalarial),
    }),
    principal: {
      titulo: t('brecha.principal'),
      grafico: cuadroSinoptico(filas, {
        mujeres: MUJERES,
        hombres: HOMBRES,
        diferencia: t('brecha.diferencia'),
        nombre: t('brecha.principal'),
      }),
    },
    pruebas: [pruebaDelReparto(b, fuente), pruebaDelSalario(s, fuente)],
  };
}
