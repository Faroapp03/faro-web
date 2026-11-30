/**
 * 04 · La tarjeta del paro por edad, igual en Cataluña y en la UE: la tasa de paro media de los últimos doce meses de
 * los menores de 25 años, de 25 años o más y de todas las edades. Cataluña, con los cuatro últimos trimestres de la EPA
 * del INE; la UE, con los doce últimos meses de Eurostat. Sale del extracto paro-edad-sexo.json, junto a este archivo.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const EXTRACTO = join(import.meta.dirname, 'paro-edad-sexo.json');

type Territorio = { periodos: string[]; tasas: Record<string, number[] | undefined> };

/** La tasa media de un tramo de edad; si a la serie le falta algún periodo, la construcción se detiene. */
function media(territorio: Territorio, edad: 'jovenes' | 'mayores' | 'total'): number {
  const serie = territorio.tasas[edad];
  if (!serie || serie.length !== territorio.periodos.length || serie.some((valor) => typeof valor !== 'number')) {
    throw new Error(`El paro por edad no tiene la serie completa de ${edad}`);
  }
  return serie.reduce((suma, valor) => suma + valor, 0) / serie.length;
}

export function paroPorEdadYSexo(clave: 'cataluna' | 'ue') {
  const territorio = (JSON.parse(readFileSync(EXTRACTO, 'utf8')) as Record<string, Territorio | undefined>)[clave];
  if (!territorio?.periodos.length) {
    throw new Error(`Falta el paro por edad de ${clave} en paro-edad-sexo.json`);
  }
  return {
    desde: territorio.periodos[0] ?? '',
    hasta: territorio.periodos.at(-1) ?? '',
    jovenes: media(territorio, 'jovenes'),
    mayores: media(territorio, 'mayores'),
    total: media(territorio, 'total'),
  };
}
