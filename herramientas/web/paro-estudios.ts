/**
 * 04 · La tarjeta «Cuantos más estudios, menos paro», igual en Cataluña y en la UE: la tasa de paro de 15 a 74 años
 * según los estudios terminados, el último año que publica Eurostat. Sale del extracto paro-estudios.json, junto a este
 * archivo.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const EXTRACTO = join(import.meta.dirname, 'paro-estudios.json');

type Territorio = { anio: number; basicos: number; medios: number; superiores: number };

export function paroPorEstudios(clave: 'cataluna' | 'ue'): Territorio {
  const territorio = (JSON.parse(readFileSync(EXTRACTO, 'utf8')) as Record<string, Partial<Territorio> | undefined>)[
    clave
  ];
  const { anio, basicos, medios, superiores } = territorio ?? {};
  if (
    typeof anio !== 'number' ||
    typeof basicos !== 'number' ||
    typeof medios !== 'number' ||
    typeof superiores !== 'number'
  ) {
    throw new Error(`Falta el paro por estudios de ${clave} en paro-estudios.json`);
  }
  return { anio, basicos, medios, superiores };
}
