/** Intención privada de rotar los dos Workers sin consumir ni reescribir una generación. */
import { esObjeto } from '../comun/json.ts';
import { ID_COMPROBACION } from './comprobacion-reserva.ts';
import { exigirTrabajo, objetoTrabajo } from './trabajos.ts';

const SHA = /^[a-f0-9]{64}$/u;
const REVISION = /^[a-f0-9]{40}$/u;
const PAQUETE = /^[a-f0-9]{16}$/u;
const MAX_PIN = 4096;

export function leerArtefactoPuente(valor: unknown) {
  const o = objetoTrabajo(valor, 'huellaPaquete,revisionCodigo,sha256Artefacto');
  exigirTrabajo(typeof o.revisionCodigo === 'string' && REVISION.test(o.revisionCodigo));
  exigirTrabajo(typeof o.huellaPaquete === 'string' && PAQUETE.test(o.huellaPaquete));
  exigirTrabajo(typeof o.sha256Artefacto === 'string' && SHA.test(o.sha256Artefacto));
  return { revisionCodigo: o.revisionCodigo, huellaPaquete: o.huellaPaquete, sha256Artefacto: o.sha256Artefacto };
}

function entrega(valor: unknown) {
  const o = objetoTrabajo(valor, 'huellaPaquete,revisionCodigo,sha256Artefacto,sha256ManifiestoPaquete');
  const artefacto = leerArtefactoPuente({
    revisionCodigo: o.revisionCodigo,
    huellaPaquete: o.huellaPaquete,
    sha256Artefacto: o.sha256Artefacto,
  });
  const sha256ManifiestoPaquete = o.sha256ManifiestoPaquete;
  exigirTrabajo(
    typeof sha256ManifiestoPaquete === 'string' &&
      SHA.test(sha256ManifiestoPaquete) &&
      sha256ManifiestoPaquete.startsWith(artefacto.huellaPaquete),
  );
  return { ...artefacto, sha256ManifiestoPaquete };
}

export function leerIdentidadPuente(valor: unknown) {
  const o = objetoTrabajo(valor, 'artefactoHistorico,intencionId');
  exigirTrabajo(typeof o.intencionId === 'string' && ID_COMPROBACION.test(o.intencionId));
  return { intencionId: o.intencionId, artefactoHistorico: leerArtefactoPuente(o.artefactoHistorico) };
}

function parejaDeVersion(valor: unknown) {
  const o = objetoTrabajo(valor, 'deploymentId,versionId');
  exigirTrabajo(typeof o.versionId === 'string' && ID_COMPROBACION.test(o.versionId));
  exigirTrabajo(typeof o.deploymentId === 'string' && ID_COMPROBACION.test(o.deploymentId));
  return { versionId: o.versionId, deploymentId: o.deploymentId };
}

export function leerPinPuente(valor: unknown) {
  const p = objetoTrabajo(valor, 'cursos,identidad,ranura,ranuras,version');
  exigirTrabajo(p.version === 1 && (p.ranura === 'A' || p.ranura === 'B'));
  const identidad = leerIdentidadPuente(p.identidad);
  const contenido = objetoTrabajo(p.ranuras, 'A,B');
  const ranuras = { A: entrega(contenido.A), B: entrega(contenido.B) };
  exigirTrabajo(ranuras.A.revisionCodigo === ranuras.B.revisionCodigo);
  const activa = ranuras[p.ranura];
  exigirTrabajo(activa.revisionCodigo !== identidad.artefactoHistorico.revisionCodigo);
  exigirTrabajo(activa.huellaPaquete === identidad.artefactoHistorico.huellaPaquete);
  return { version: 1 as const, identidad, ranura: p.ranura as 'A' | 'B', ranuras, cursos: parejaDeVersion(p.cursos) };
}

export type PinPuente = ReturnType<typeof leerPinPuente>;
export type PuertoComprobacionPuente = (pin: PinPuente, versionId: string, senal: AbortSignal) => Promise<boolean>;

/** La declaración solo la puede fijar el instalador junto al pin OIDC de la nueva versión. */
export function pinPuenteDeLaVersion(valor: unknown): PinPuente | null {
  if (typeof valor !== 'string' || valor.length === 0 || valor.length > MAX_PIN) {
    return null;
  }
  try {
    return leerPinPuente(JSON.parse(valor));
  } catch {
    return null;
  }
}

export function idDeVersionDelEntorno(valor: unknown): string | null {
  return esObjeto(valor) && typeof valor.id === 'string' && ID_COMPROBACION.test(valor.id) ? valor.id : null;
}
