import type { FichaListado, ListadoCursos } from '../../src/catalogo-cursos/listado.ts';

const HORAS_BREVES = 10;
const HORAS_MEDIAS = 40;
const AREAS_DESTACADAS = 4;

function tramoDeHoras({ valor, motivo }: FichaListado['hechos']['horas_publicadas']) {
  if (motivo !== 'conocido' || typeof valor !== 'number') {
    return 'sin-dato';
  }
  if (valor <= HORAS_BREVES) {
    return 'breve';
  }
  return valor <= HORAS_MEDIAS ? 'media' : 'larga';
}

/** Cuenta ofertas gratuitas de la edición acreditada que utiliza la página Cursos. */
export function resumirCursos({ ofertas, corte_proyeccion_utc }: ListadoCursos) {
  const proveedores = new Map<string, number>();
  const modalidades = new Map<string, number>();
  const temas = new Map<string, number>();
  const horas = new Map<string, number>();
  function sumar(cuentas: Map<string, number>, nombre: string) {
    cuentas.set(nombre, (cuentas.get(nombre) ?? 0) + 1);
  }
  for (const oferta of ofertas) {
    sumar(proveedores, oferta.proveedor);
    const modalidad = oferta.hechos.modalidad;
    sumar(modalidades, modalidad.motivo === 'conocido' ? String(modalidad.valor) : 'sin-dato');
    sumar(horas, tramoDeHoras(oferta.hechos.horas_publicadas));
    for (const tema of new Set(oferta.temas)) {
      if (tema !== 'no-indicado') {
        sumar(temas, tema);
      }
    }
  }
  const ordenadas = (cuentas: Map<string, number>) =>
    [...cuentas].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'));
  const porDuracion = ['breve', 'media', 'larga', 'sin-dato'].map((id): [string, number] => [id, horas.get(id) ?? 0]);
  return {
    total: ofertas.length,
    fecha: corte_proyeccion_utc.slice(0, 10),
    proveedores: ordenadas(proveedores),
    modalidades: ordenadas(modalidades),
    horas: porDuracion,
    temas: ordenadas(temas).slice(0, AREAS_DESTACADAS),
  };
}
