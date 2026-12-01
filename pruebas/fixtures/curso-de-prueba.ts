import type { Datos } from '../../src/dominio/tipos-paquete.ts';
import { datosMinimos, ocupacion } from './datos-referencias-grupos.ts';

export const CURSO_DE_PRUEBA = 'curso-soc-sintetico';
export const OCUPACION_DE_PRUEBA = { isco: '9998', esco: '9998.1' } as const;

/** Relación sintética ESCO → CNO → especialidad → curso SOC que termina el día del escenario. */
export function datosConCurso(fin: string): Datos {
  const { isco, esco } = OCUPACION_DE_PRUEBA;
  const grupoCno = '9998';
  const cno = `${grupoCno}0001`;
  const especialidad = 'TEST0001';
  const titulo = 'Ocupación de prueba';
  return datosMinimos({
    esco: { competencias: [], ocupaciones: { [esco]: ocupacion(isco, titulo) } },
    clasificaciones: {
      cno11: { [grupoCno]: { titulo, nivel: '4', padre: '999' } },
      isco08_es: { [isco]: titulo },
      isco08_a_cno11: { [isco]: [{ cno11: grupoCno, tipo: '1:1' }] },
    },
    formacion: {
      fuentes: { sepe: 'SEPE de prueba', soc: 'SOC de prueba', eures: 'EURES de prueba' },
      fecha_cursos: fin,
      cobertura: { sepe: 1, soc: 1, eures: 1 },
      ocupaciones: { [esco]: [[cno, 'exacta', titulo]] },
      especialidades: {
        [especialidad]: {
          nombre: 'Especialidad de prueba',
          nivel: '1',
          horas: '1',
          familia: 'Prueba',
          modalidad: 'Presencial',
          ocupaciones: [cno],
          ficha: 'https://formacion.invalid/programa',
        },
      },
      cursos: [
        {
          id: CURSO_DE_PRUEBA,
          nombre: 'Curso sintético del SOC',
          especialidades: [especialidad],
          modalidad: 'Presencial',
          municipio: 'Municipio de prueba',
          inicio: fin,
          fin,
          horas: '1',
          estado: 'En inscripción',
          centro: 'Centro de prueba',
          enlace: 'https://formacion.invalid/curso',
        },
      ],
    },
  });
}
