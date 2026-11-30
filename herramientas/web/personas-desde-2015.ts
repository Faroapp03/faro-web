/**
 * 04 · La tarjeta «Antes y ahora», igual en Cataluña y en la UE: las personas de 15 a 74 años con empleo y en paro, año
 * a año desde 2015 (Eurostat). El extracto las trae en miles; aquí pasan a personas. Sale de personas-desde-2015.json,
 * junto a este archivo.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const EXTRACTO = join(import.meta.dirname, 'personas-desde-2015.json');
const MIL = 1000;

type Territorio = { anios: number[]; empleo_miles: number[]; paro_miles: number[] };

export function personasConEmpleoYEnParo(clave: 'cataluna' | 'ue') {
  const territorio = (JSON.parse(readFileSync(EXTRACTO, 'utf8')) as Record<string, Partial<Territorio> | undefined>)[
    clave
  ];
  const { anios, empleo_miles: empleo, paro_miles: paro } = territorio ?? {};
  const completa = (serie: number[] | undefined): serie is number[] =>
    Array.isArray(serie) && serie.length === anios?.length && serie.every((valor) => typeof valor === 'number');
  if (!anios?.length || !completa(empleo) || !completa(paro)) {
    throw new Error(`Faltan las personas con empleo y en paro de ${clave} en personas-desde-2015.json`);
  }
  return { anios, empleo: empleo.map((miles) => miles * MIL), paro: paro.map((miles) => miles * MIL) };
}
