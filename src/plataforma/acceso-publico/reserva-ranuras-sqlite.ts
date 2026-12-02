/** Reserva experimental de dos ranuras: misma transacción SQLite que la reserva nativa. */
import type {
  ActivacionPrivada,
  ResultadoTransicionActivacion,
  SolicitudActivacion,
} from '../../administracion/activacion.ts';
import type { IdentidadEjecucionGitHub } from '../../administracion/oidc-github.ts';
import {
  idDeVersionDelEntorno,
  leerArtefactoPuente,
  leerIdentidadPuente,
  pinPuenteDeLaVersion,
} from '../../administracion/puente-codigo.ts';
import { esIdEjecucion, exigirTrabajo, leerReferenciaTrabajo, objetoTrabajo } from '../../administracion/trabajos.ts';
import { esObjeto } from '../../comun/json.ts';
import { leerActivacionSqlite, reservarActivacionSqlite } from './activacion-sqlite.ts';
import { retirarMarcaCandidato } from './candidato-pendiente-sqlite.ts';
import { prepararMarcaSinCambio, sinCambioRegistrado } from './marca-sin-cambio-sqlite.ts';
import type { SqlAccesoPublico } from './sqlite.ts';
import { identidadCoincide, leerTrabajosSqlite } from './trabajos-sqlite.ts';

const SHA = /^[a-f0-9]{64}$/;
const CODIGO = /^[a-f0-9]{40}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

function version(valor: unknown) {
  const o = objetoTrabajo(valor, 'deploymentId,versionId');
  exigirTrabajo(typeof o.versionId === 'string' && UUID.test(o.versionId));
  exigirTrabajo(typeof o.deploymentId === 'string' && UUID.test(o.deploymentId));
  return { versionId: o.versionId, deploymentId: o.deploymentId };
}
function historia(
  o: Record<string, unknown>,
  previo: ReturnType<typeof leerArtefactoPuente>,
  puente: ReturnType<typeof leerIdentidadPuente> | undefined,
) {
  const g = objetoTrabajo(o.generacionAnterior, 'revisionCodigo,sha256Manifiesto');
  const a = objetoTrabajo(o.actaAnterior, 'huellaRecibo,revisionReserva,runId,solicitudId');
  const ref = leerReferenciaTrabajo({ solicitudId: a.solicitudId, revisionReserva: a.revisionReserva });
  exigirTrabajo(
    typeof g.revisionCodigo === 'string' &&
      CODIGO.test(g.revisionCodigo) &&
      typeof g.sha256Manifiesto === 'string' &&
      SHA.test(g.sha256Manifiesto),
  );
  exigirTrabajo(g.revisionCodigo === (puente?.artefactoHistorico ?? previo).revisionCodigo);
  exigirTrabajo(!puente || puente.artefactoHistorico.huellaPaquete === previo.huellaPaquete);
  exigirTrabajo(esIdEjecucion(a.runId) && typeof a.huellaRecibo === 'string' && SHA.test(a.huellaRecibo));
  return {
    generacionAnterior: { revisionCodigo: g.revisionCodigo, sha256Manifiesto: g.sha256Manifiesto },
    actaAnterior: { ...ref, runId: a.runId, huellaRecibo: a.huellaRecibo },
  };
}

export function leerAnclaRanuras(valor: unknown) {
  const extendida = esObjeto(valor) && Object.hasOwn(valor, 'generacionAnterior');
  const conPuente = extendida && Object.hasOwn(valor, 'puente');
  const o = objetoTrabajo(
    valor,
    extendida
      ? 'actaAnterior,artefacto,candidato,cursos,generacionAnterior,principal,' +
          (conPuente ? 'puente,' : '') +
          'ranura,sha256ManifiestoPaquete,sha256Pareja'
      : 'artefacto,candidato,cursos,principal,ranura,sha256ManifiestoPaquete,sha256Pareja',
  );
  exigirTrabajo(o.ranura === 'A' || o.ranura === 'B');
  exigirTrabajo(typeof o.sha256Pareja === 'string' && SHA.test(o.sha256Pareja));
  exigirTrabajo(typeof o.sha256ManifiestoPaquete === 'string' && SHA.test(o.sha256ManifiestoPaquete));
  const previo = leerArtefactoPuente(o.artefacto);
  const candidato = leerArtefactoPuente(o.candidato);
  exigirTrabajo(previo.revisionCodigo === candidato.revisionCodigo);
  exigirTrabajo(o.sha256ManifiestoPaquete.startsWith(candidato.huellaPaquete));
  exigirTrabajo(JSON.stringify(previo) !== JSON.stringify(candidato));
  const puente = conPuente ? leerIdentidadPuente(o.puente) : undefined;
  return {
    ranura: o.ranura,
    principal: version(o.principal),
    cursos: version(o.cursos),
    artefacto: previo,
    candidato,
    sha256Pareja: o.sha256Pareja,
    sha256ManifiestoPaquete: o.sha256ManifiestoPaquete,
    ...(extendida ? historia(o, previo, puente) : {}),
    ...(puente ? { puente } : {}),
  };
}
export function esComprobacionSinCambio(valor: unknown): boolean {
  return esObjeto(valor) && valor.tipo === 'sin-cambio';
}

export function leerComprobacionSinCambio(valor: unknown) {
  const conPuente = esObjeto(valor) && Object.hasOwn(valor, 'puente');
  const o = objetoTrabajo(
    valor,
    'actaAnterior,artefacto,cursos,generacionAnterior,huellaRecibo,principal,' +
      (conPuente ? 'puente,' : '') +
      'ranura,tipo',
  );
  exigirTrabajo(
    o.tipo === 'sin-cambio' &&
      (o.ranura === 'A' || o.ranura === 'B') &&
      typeof o.huellaRecibo === 'string' &&
      SHA.test(o.huellaRecibo),
  );
  const previo = leerArtefactoPuente(o.artefacto);
  const puente = conPuente ? leerIdentidadPuente(o.puente) : undefined;
  return {
    tipo: 'sin-cambio' as const,
    huellaRecibo: o.huellaRecibo,
    ranura: o.ranura,
    principal: version(o.principal),
    cursos: version(o.cursos),
    artefacto: previo,
    ...historia(o, previo, puente),
    ...(puente ? { puente } : {}),
  };
}
/** Debe prepararse por la instalación, antes de admitir la primera reserva doble. */
export function prepararAnclasRanurasSqlite(sql: SqlAccesoPublico): void {
  prepararMarcaSinCambio(sql);
  sql.ejecutar(`CREATE TABLE IF NOT EXISTS administracion_ancla_ranuras (
    id INTEGER PRIMARY KEY CHECK(id=1), solicitud TEXT NOT NULL, ancla TEXT NOT NULL, progreso TEXT NOT NULL) STRICT`);
}

function guardarAncla(sql: SqlAccesoPublico, clave: string, serial: string): void {
  sql.ejecutar(
    'INSERT INTO administracion_ancla_ranuras (id,solicitud,ancla,progreso) VALUES (1,?,?,?) ON CONFLICT(id) DO UPDATE SET solicitud=excluded.solicitud,ancla=excluded.ancla,progreso=excluded.progreso',
    clave,
    serial,
    JSON.stringify({
      version: 1,
      revision: 0,
      fase: 'reservada',
      versionIntermedia: null,
      deploymentIntermedio: null,
      ultimoPaso: null,
    }),
  );
}

type ContextoReservaRanuras = {
  identidad: IdentidadEjecucionGitHub;
  ahora: number;
  puente?: { pin: unknown; metadata: unknown };
};

function cotejarBaseDeLaReserva(
  previa: ActivacionPrivada,
  ancla: ReturnType<typeof leerAnclaRanuras> | ReturnType<typeof leerComprobacionSinCambio>,
  contexto: ContextoReservaRanuras,
): void {
  exigirTrabajo(previa.evidencia !== null);
  const artefactoHistorico = ancla.puente?.artefactoHistorico ?? ancla.artefacto;
  exigirTrabajo(JSON.stringify(previa.evidencia.artefacto) === JSON.stringify(artefactoHistorico));
  if ('generacionAnterior' in ancla) {
    exigirTrabajo(JSON.stringify(previa.evidencia.generacion) === JSON.stringify(ancla.generacionAnterior));
    const anterior = previa.trabajo;
    exigirTrabajo(
      ancla.actaAnterior?.solicitudId === anterior.solicitudId &&
        ancla.actaAnterior.revisionReserva === anterior.revisionReserva &&
        ancla.actaAnterior.runId === anterior.runId &&
        ancla.actaAnterior.huellaRecibo === anterior.huellaRecibo,
    );
  }
  if (ancla.puente) {
    const pin = pinPuenteDeLaVersion(contexto.puente?.pin);
    exigirTrabajo(
      pin !== null &&
        pin.ranura === ancla.ranura &&
        JSON.stringify(pin.identidad) === JSON.stringify(ancla.puente) &&
        JSON.stringify(pin.cursos) === JSON.stringify(ancla.cursos) &&
        idDeVersionDelEntorno(contexto.puente?.metadata) === ancla.principal.versionId,
    );
    const { sha256ManifiestoPaquete: _manifiesto, ...entrega } = pin.ranuras[pin.ranura];
    exigirTrabajo(
      previa.versionId !== ancla.principal.versionId &&
        previa.versionIdCursos !== ancla.cursos.versionId &&
        JSON.stringify(entrega) === JSON.stringify(ancla.artefacto) &&
        contexto.identidad.sha === entrega.revisionCodigo,
    );
  } else {
    exigirTrabajo(
      previa.versionId === ancla.principal.versionId && previa.deploymentId === ancla.principal.deploymentId,
    );
    exigirTrabajo(
      previa.versionIdCursos === ancla.cursos.versionId && previa.deploymentIdCursos === ancla.cursos.deploymentId,
    );
  }
}

/**
 * Reserva y fija el ancla en la misma transacción del llamador. El proveedor y los artefactos firmados se
 * comprueban fuera. Aquí se cotejan el CAS y la activación histórica.
 */
export function reservarConAnclaSqlite(
  sql: SqlAccesoPublico,
  solicitud: SolicitudActivacion,
  entrada: unknown,
  contexto: ContextoReservaRanuras,
): ResultadoTransicionActivacion {
  const { identidad, ahora } = contexto;
  const ancla = leerAnclaRanuras(entrada);
  const clave = JSON.stringify({
    solicitudId: solicitud.solicitudId,
    revisionReserva: solicitud.revisionReserva,
    runId: solicitud.runId,
    revisionEsperada: solicitud.revisionEsperada,
  });
  const serial = JSON.stringify(ancla);
  const filas = sql.filas('SELECT solicitud,ancla FROM administracion_ancla_ranuras WHERE id=1');
  exigirTrabajo(filas.length <= 1);
  const repeticion = filas[0]?.solicitud === clave;
  if (repeticion) {
    exigirTrabajo(filas[0]?.ancla === serial);
  } else {
    const estado = leerActivacionSqlite(sql, ahora);
    const previa = estado.ultimaActivacion;
    exigirTrabajo(estado.revision === solicitud.revisionEsperada && previa?.fase === 'confirmada');
    cotejarBaseDeLaReserva(previa, ancla, contexto);
  }
  const resultado = reservarActivacionSqlite(sql, solicitud, identidad, ahora);
  const trabajo = resultado.activacion.ultimaActivacion?.trabajo;
  if (resultado.estado === 'aplicado' || resultado.estado === 'repetido') {
    exigirTrabajo(trabajo?.confianza.sha === ancla.candidato.revisionCodigo);
    exigirTrabajo(trabajo.resultado?.huellaPaquete === ancla.candidato.huellaPaquete);
  }
  if (repeticion) {
    exigirTrabajo(resultado.estado === 'repetido');
  } else if (resultado.estado === 'aplicado') {
    guardarAncla(sql, clave, serial);
  }
  return resultado;
}

function trabajoIdentico(
  sql: SqlAccesoPublico,
  solicitud: SolicitudActivacion,
  comprobacion: ReturnType<typeof leerComprobacionSinCambio>,
  { ahora, identidad }: ContextoReservaRanuras,
) {
  const trabajo = leerTrabajosSqlite(sql, ahora).ultimoTrabajo;
  exigirTrabajo(
    trabajo?.estado === 'terminado' &&
      trabajo.inicioConfirmado &&
      trabajo.protocoloInicio === 'obligatorio' &&
      trabajo.solicitudId === solicitud.solicitudId &&
      trabajo.revisionReserva === solicitud.revisionReserva &&
      trabajo.runId === solicitud.runId &&
      trabajo.runId === identidad.runId &&
      trabajo.resultado?.resultado === 'validado' &&
      trabajo.huellaRecibo === comprobacion.huellaRecibo &&
      trabajo.resultado.huellaPaquete === comprobacion.artefacto.huellaPaquete &&
      identidad.sha === comprobacion.artefacto.revisionCodigo &&
      identidadCoincide(identidad, trabajo.confianza, ahora, identidad.runAttempt),
  );
  return trabajo;
}

/** Dentro de la transacción del almacén: la marca solo se retira si el mismo recibo coincide con los dos roles. */
export function confirmarSinCambioSqlite(
  sql: SqlAccesoPublico,
  solicitud: SolicitudActivacion,
  entrada: unknown,
  contexto: ContextoReservaRanuras,
) {
  const comprobacion = leerComprobacionSinCambio(entrada);
  const { ahora } = contexto;
  const anterior = leerActivacionSqlite(sql, ahora);
  const trabajo = trabajoIdentico(sql, solicitud, comprobacion, contexto);
  const previa = anterior.ultimaActivacion;
  exigirTrabajo(
    anterior.revision === solicitud.revisionEsperada &&
      previa?.fase === 'confirmada' &&
      !previa.cierre &&
      trabajo.revisionReserva > (previa.reintento ?? previa.trabajo).revisionReserva,
  );
  cotejarBaseDeLaReserva(previa, comprobacion, contexto);
  const documento = JSON.stringify({ solicitud, comprobacion });
  const guardada = sinCambioRegistrado(sql, solicitud);
  if (guardada) {
    exigirTrabajo(guardada.documento === documento);
    return { estado: 'repetido' as const, solicitud, comprobacion };
  }
  // Tras un corte puede cerrar la misma reserva si su recibo y las dos versiones siguen siendo los originales.
  const pendiente = sql.filas(
    'SELECT solicitud, revision, run, recibo, sha FROM administracion_candidato_pendiente WHERE id=1',
  )[0];
  exigirTrabajo(
    pendiente?.solicitud === trabajo.solicitudId &&
      pendiente.revision === trabajo.revisionReserva &&
      pendiente.run === trabajo.runId &&
      pendiente.recibo === trabajo.huellaRecibo &&
      pendiente.sha === trabajo.confianza.sha,
  );
  retirarMarcaCandidato(sql, trabajo);
  sql.ejecutar(
    'INSERT INTO administracion_sin_cambio VALUES (1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,solicitud=excluded.solicitud,run=excluded.run,documento=excluded.documento WHERE excluded.revision>revision',
    trabajo.revisionReserva,
    trabajo.solicitudId,
    trabajo.runId,
    documento,
  );
  exigirTrabajo(sinCambioRegistrado(sql, solicitud)?.documento === documento);
  return { estado: 'aplicado' as const, solicitud, comprobacion };
}
