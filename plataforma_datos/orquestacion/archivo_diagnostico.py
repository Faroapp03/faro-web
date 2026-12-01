"""Conserva y recupera solo el informe privado de un rechazo confirmado."""

import argparse
import hashlib
import os
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path

from plataforma_datos.orquestacion.almacen_s3 import AlmacenS3
from plataforma_datos.orquestacion.almacen_trabajos import RUN
from plataforma_datos.orquestacion.claves_almacen_s3 import CLAVE_DIAGNOSTICO, MAX_INFORME_DIAGNOSTICO
from plataforma_datos.orquestacion.controles_confirmados import escribir_confirmado
from plataforma_datos.orquestacion.diagnostico_tras_rechazo import (
    INICIO,
    _carpeta,
    _leer,
    rechazo_acreditado,
)
from plataforma_datos.orquestacion.generacion_operativa import REVISION
from plataforma_datos.orquestacion.identidad_diagnostico import validar_informe
from plataforma_datos.orquestacion.transferir_generacion import configuracion_privada

MAX_IDENTIFICADOR = 2**53 - 1
PLAZO_ARCHIVO = 100
ERROR = "No se pudo confirmar el archivo privado del diagnóstico."


@dataclass(frozen=True)
class InformeParaArchivo:
    """Instantánea local y su única clave de destino."""

    clave: str
    contenido: bytes


def _clave(run: str, reserva: str, intento: str, sha256: str) -> str:
    clave = f"diagnosticos/v1/{run}/{reserva}/{intento}/{sha256}.json"
    coincidencia = CLAVE_DIAGNOSTICO.fullmatch(clave)
    if coincidencia is None or any(int(id_) > MAX_IDENTIFICADOR for id_ in coincidencia.groups()[:3]):
        raise ValueError(ERROR)
    return clave


def preparar(trabajos: Path, revision: str, run: str, intento: str) -> InformeParaArchivo | None:
    """Abre la última instantánea atómica de un diagnóstico autorizado en este job.

    Returns:
        Los bytes exactos y su clave inmutable, o None cuando quedaron sin escribir.

    Raises:
        ValueError: Si una identidad, el rechazo o el informe no se puede acreditar.
    """
    if not RUN.fullmatch(run) or not REVISION.fullmatch(revision) or intento != "1":
        raise ValueError(ERROR)
    trabajo = trabajos / f"run-{run}-{intento}"
    diagnostico = trabajo / "diagnostico"
    try:
        # Antes de abrir cualquier archivo se comprobó su carpeta inmediata y la cadena del job.
        if not all(_carpeta(ruta) for ruta in (trabajos, trabajo, diagnostico)):
            raise ValueError(ERROR)
        contenido = _leer(diagnostico / "informe.json", MAX_INFORME_DIAGNOSTICO)
    except FileNotFoundError:
        return None
    if _leer(trabajo / INICIO, 2) != b"1\n":
        raise ValueError(ERROR)
    dia, identidad = rechazo_acreditado(trabajo, revision, run)
    informe = validar_informe(contenido)
    if informe.get("rechazo") != identidad or informe["dia"] != dia or informe["revisionCodigo"] != revision:
        raise ValueError(ERROR)
    clave = _clave(run, str(identidad["revisionReserva"]), intento, hashlib.sha256(contenido).hexdigest())
    return InformeParaArchivo(clave, contenido)


def guardar(almacen: AlmacenS3, archivo: InformeParaArchivo) -> None:
    """Crea solo la clave por digest y coteja sus bytes antes de confirmar el archivo.

    Raises:
        ValueError: Si el destino no es de diagnóstico o se encontraron otros bytes en su clave.
        OSError: Si el almacén no permite confirmar los bytes exactos tras un acuse incierto.
    """
    clave = archivo.clave
    identidad = CLAVE_DIAGNOSTICO.fullmatch(clave)
    if identidad is None or hashlib.sha256(archivo.contenido).hexdigest() != identidad[4]:
        raise ValueError(ERROR)
    guardado = almacen.leer_control(clave, MAX_INFORME_DIAGNOSTICO)
    if guardado is None:
        escribir_confirmado(clave, archivo.contenido, None, almacen, bytes_maximos=MAX_INFORME_DIAGNOSTICO)
    elif guardado[0] != archivo.contenido:
        raise ValueError(ERROR)


def _leer_archivo(almacen: AlmacenS3, clave: str, sha256: str, destino: Path) -> None:
    lectura = almacen.leer_control(clave, MAX_INFORME_DIAGNOSTICO)
    if lectura is None or hashlib.sha256(lectura[0]).hexdigest() != sha256:
        raise ValueError(ERROR)
    informe = validar_informe(lectura[0])
    identidad = informe.get("rechazo")
    if (
        identidad is not None
        and _clave(identidad["runId"], str(identidad["revisionReserva"]), identidad["runAttempt"], sha256) != clave
    ):
        raise ValueError(ERROR)
    if not _carpeta(destino.parent) or destino.exists() or destino.is_symlink():
        raise ValueError(ERROR)
    with tempfile.NamedTemporaryFile(dir=destino.parent, prefix=".diagnostico-", delete=False) as archivo:
        temporal = Path(archivo.name)
        try:
            archivo.write(lectura[0])
            archivo.flush()
            os.fsync(archivo.fileno())
            os.link(temporal, destino, follow_symlinks=False)
        finally:
            temporal.unlink()


def main(argv: list[str] | None = None) -> int:
    """Archivo de un solo informe y recuperación por huella hacia un archivo local nuevo.

    Returns:
        Cero para verificado, uno si no se confirma y dos si falta el informe local.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    acciones = parser.add_subparsers(dest="accion", required=True)
    almacenar = acciones.add_parser("guardar")
    almacenar.add_argument("trabajos", type=Path)
    almacenar.add_argument("revision")
    almacenar.add_argument("run")
    almacenar.add_argument("intento")
    leer = acciones.add_parser("leer")
    for campo in ("run", "reserva", "intento", "sha256"):
        leer.add_argument(campo)
    leer.add_argument("destino", type=Path)
    args = parser.parse_args(argv)
    try:
        if args.accion == "guardar":
            archivo = preparar(args.trabajos, args.revision, args.run, args.intento)
            if archivo is None:
                print("diagnostico_archivo=omitido")
                return 2
            with (
                AlmacenS3(configuracion_privada(os.environ)) as almacen,
                almacen.limitar_hasta(time.monotonic() + PLAZO_ARCHIVO),
            ):
                guardar(almacen, archivo)
        else:
            clave = _clave(args.run, args.reserva, args.intento, args.sha256)
            with (
                AlmacenS3(configuracion_privada(os.environ)) as almacen,
                almacen.limitar_hasta(time.monotonic() + PLAZO_ARCHIVO),
            ):
                _leer_archivo(almacen, clave, args.sha256, args.destino)
    except (OSError, ValueError, RecursionError):
        print("diagnostico_archivo=no-confirmado", file=sys.stderr)
        return 1
    print("diagnostico_archivo=verificado")
    return 0


if __name__ == "__main__":
    sys.exit(main())
