/** Fases locales de la fachada intermedia; el llamador debe conservar la transacción SQLite. */
import { autoridadActivacion } from '../../administracion/activacion.ts';
import type { IdentidadEjecucionGitHub } from '../../administracion/oidc-github.ts';
import { exigirTrabajo, objetoTrabajo, type ReferenciaTrabajo } from '../../administracion/trabajos.ts';
import { leerActivacionSqlite } from './activacion-sqlite.ts';
import { leerAnclaRanuras } from './reserva-ranuras-sqlite.ts';
import type { SqlAccesoPublico } from './sqlite.ts';
import { identidadCoincide } from './trabajos-sqlite.ts';

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
type Fase =
  | 'reservada'
  | 'subiendo-intermedio'
  | 'intermedio-subido'
  | 'promoviendo-intermedio'
  | 'principal-intermedio-confirmado';
interface Progreso {
  version: 1;
  revision: number;
  fase: Fase;
  versionIntermedia: string | null;
  deploymentIntermedio: string | null;
  ultimoPaso: object | null;
}
function validarUltimoPaso(o: Record<string, unknown>): void {
  if (o.fase === 'reservada') {
    exigirTrabajo(o.ultimoPaso === null);
  } else {
    const paso = leerPasoIntermedio(o.ultimoPaso);
    exigirTrabajo(paso.tipo === o.fase);
    if ('versionId' in paso) {
      exigirTrabajo(paso.versionId === o.versionIntermedia);
    }
    if ('deploymentId' in paso) {
      exigirTrabajo(paso.deploymentId === o.deploymentIntermedio);
    }
  }
}
export function leerProgresoRanuras(valor: unknown): Progreso {
  const o = objetoTrabajo(valor, 'deploymentIntermedio,fase,revision,ultimoPaso,version,versionIntermedia');
  exigirTrabajo(o.version === 1 && Number.isSafeInteger(o.revision) && Number(o.revision) >= 0);
  exigirTrabajo(
    [
      'reservada',
      'subiendo-intermedio',
      'intermedio-subido',
      'promoviendo-intermedio',
      'principal-intermedio-confirmado',
    ].includes(String(o.fase)),
  );
  const conVersion = ['intermedio-subido', 'promoviendo-intermedio', 'principal-intermedio-confirmado'].includes(
    String(o.fase),
  );
  exigirTrabajo(
    conVersion
      ? typeof o.versionIntermedia === 'string' && UUID.test(o.versionIntermedia)
      : o.versionIntermedia === null,
  );
  exigirTrabajo(
    o.fase === 'principal-intermedio-confirmado'
      ? typeof o.deploymentIntermedio === 'string' && UUID.test(o.deploymentIntermedio)
      : o.deploymentIntermedio === null,
  );
  const fases = [
    'reservada',
    'subiendo-intermedio',
    'intermedio-subido',
    'promoviendo-intermedio',
    'principal-intermedio-confirmado',
  ];
  exigirTrabajo(o.revision === fases.indexOf(String(o.fase)));
  validarUltimoPaso(o);
  return o as unknown as Progreso;
}
function contexto(
  sql: SqlAccesoPublico,
  solicitud: ReferenciaTrabajo,
  identidad: IdentidadEjecucionGitHub,
  ahora: number,
) {
  const tablas = sql.filas("SELECT name FROM sqlite_master WHERE type='table' AND name='administracion_ancla_ranuras'");
  if (tablas.length === 0) {
    return null;
  }
  exigirTrabajo(tablas.length === 1);
  const filas = sql.filas('SELECT solicitud,ancla,progreso FROM administracion_ancla_ranuras WHERE id=1');
  exigirTrabajo(filas.length === 1);
  const fila = objetoTrabajo(filas[0], 'ancla,progreso,solicitud');
  exigirTrabajo(
    typeof fila.solicitud === 'string' && typeof fila.ancla === 'string' && typeof fila.progreso === 'string',
  );
  const guardada = objetoTrabajo(JSON.parse(fila.solicitud), 'revisionEsperada,revisionReserva,runId,solicitudId');
  const actual = leerActivacionSqlite(sql, ahora).ultimaActivacion;
  if (!actual) {
    return null;
  }
  const quien = autoridadActivacion(actual);
  const intento = actual.recuperacion?.intento ?? '1';
  if (
    guardada.solicitudId !== solicitud.solicitudId ||
    guardada.revisionReserva !== solicitud.revisionReserva ||
    guardada.runId !== identidad.runId ||
    quien.solicitudId !== solicitud.solicitudId ||
    quien.revisionReserva !== solicitud.revisionReserva ||
    quien.runId !== identidad.runId ||
    !identidadCoincide(identidad, quien.confianza, ahora, intento)
  ) {
    return null;
  }
  return {
    actual,
    ancla: leerAnclaRanuras(JSON.parse(fila.ancla)),
    progreso: leerProgresoRanuras(JSON.parse(fila.progreso)),
  };
}
/** Recupera el progreso solo para la ejecución que conserva la reserva. */
export function leerProgresoIntermedioSqlite(
  sql: SqlAccesoPublico,
  solicitud: ReferenciaTrabajo,
  identidad: IdentidadEjecucionGitHub,
  ahora: number,
) {
  const c = contexto(sql, solicitud, identidad, ahora);
  return c === null ? null : { ancla: c.ancla, progreso: c.progreso };
}
/** Devuelve solo la identidad sellada de la reserva en la fase autorizada; nunca elige una ranura por petición. */
export function autorizarComprobacionReservaSqlite(
  sql: SqlAccesoPublico,
  solicitud: ReferenciaTrabajo,
  identidad: IdentidadEjecucionGitHub,
  ahora: number,
) {
  const c = contexto(sql, solicitud, identidad, ahora);
  if (
    !c ||
    !['cursos-confirmado', 'subiendo', 'subida'].includes(c.actual.fase) ||
    c.progreso.fase !== 'principal-intermedio-confirmado'
  ) {
    return null;
  }
  exigirTrabajo(typeof c.actual.versionIdCursos === 'string' && typeof c.progreso.versionIntermedia === 'string');
  return {
    versionIdPrincipal: c.progreso.versionIntermedia,
    versionIdCursos: c.actual.versionIdCursos,
    huellaPaquete: c.ancla.candidato.huellaPaquete,
    sha256ManifiestoPaquete: c.ancla.sha256ManifiestoPaquete,
    sha256Artefacto: c.ancla.candidato.sha256Artefacto,
  };
}

type PasoIntermedio =
  | { tipo: 'subiendo-intermedio' | 'promoviendo-intermedio' }
  | { tipo: 'intermedio-subido'; versionId: string }
  | { tipo: 'principal-intermedio-confirmado'; versionId: string; deploymentId: string };

export function leerPasoIntermedio(entrada: unknown): PasoIntermedio {
  exigirTrabajo(entrada !== null && typeof entrada === 'object');
  const tipo = Object.getOwnPropertyDescriptor(entrada, 'tipo')?.value;
  if (tipo === 'subiendo-intermedio' || tipo === 'promoviendo-intermedio') {
    objetoTrabajo(entrada, 'tipo');
    return { tipo };
  }
  if (tipo === 'intermedio-subido') {
    const o = objetoTrabajo(entrada, 'tipo,versionId');
    exigirTrabajo(typeof o.versionId === 'string' && UUID.test(o.versionId));
    return { tipo, versionId: o.versionId };
  }
  const o = objetoTrabajo(entrada, 'deploymentId,tipo,versionId');
  exigirTrabajo(tipo === 'principal-intermedio-confirmado');
  exigirTrabajo(typeof o.versionId === 'string' && UUID.test(o.versionId));
  exigirTrabajo(typeof o.deploymentId === 'string' && UUID.test(o.deploymentId));
  return { tipo, versionId: o.versionId, deploymentId: o.deploymentId };
}
function aplicarPaso(progreso: Progreso, paso: PasoIntermedio): Progreso {
  switch (paso.tipo) {
    case 'subiendo-intermedio':
      exigirTrabajo(progreso.fase === 'reservada');
      break;
    case 'intermedio-subido':
      exigirTrabajo(progreso.fase === 'subiendo-intermedio');
      break;
    case 'promoviendo-intermedio':
      exigirTrabajo(progreso.fase === 'intermedio-subido');
      break;
    case 'principal-intermedio-confirmado':
      exigirTrabajo(progreso.fase === 'promoviendo-intermedio' && paso.versionId === progreso.versionIntermedia);
      break;
  }
  return {
    version: 1,
    revision: progreso.revision + 1,
    fase: paso.tipo,
    versionIntermedia: paso.tipo === 'intermedio-subido' ? paso.versionId : progreso.versionIntermedia,
    deploymentIntermedio: paso.tipo === 'principal-intermedio-confirmado' ? paso.deploymentId : null,
    ultimoPaso: paso,
  };
}
/** Aplica un paso por CAS en la transacción abierta; repetir el mismo paso no concede otro efecto. */
export function registrarPasoIntermedioSqlite(
  sql: SqlAccesoPublico,
  solicitud: ReferenciaTrabajo,
  entrada: unknown,
  contextoOperacion: { identidad: IdentidadEjecucionGitHub; ahora: number; revisionEsperada: number },
) {
  const { identidad, ahora, revisionEsperada } = contextoOperacion;
  const c = contexto(sql, solicitud, identidad, ahora);
  exigirTrabajo(c !== null && c.actual.fase === 'cursos-confirmado');
  const paso = leerPasoIntermedio(entrada);
  const p = c.progreso;
  if (revisionEsperada + 1 === p.revision && JSON.stringify(p.ultimoPaso) === JSON.stringify(paso)) {
    return { estado: 'repetido', progreso: p };
  }
  exigirTrabajo(Number.isSafeInteger(revisionEsperada) && revisionEsperada === p.revision);
  const siguiente = aplicarPaso(p, paso);
  sql.ejecutar('UPDATE administracion_ancla_ranuras SET progreso=? WHERE id=1', JSON.stringify(siguiente));
  return { estado: 'aplicado', progreso: siguiente };
}
