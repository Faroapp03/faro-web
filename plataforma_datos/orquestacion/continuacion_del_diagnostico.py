"""Verifica en un runner nuevo el informe, el recibo y la selección exacta del candidato."""

import hashlib
import subprocess
from dataclasses import dataclass
from pathlib import Path

from plataforma_datos.orquestacion import generacion_operativa as gen
from plataforma_datos.orquestacion.almacen_trabajos import MAX_RECIBO_BYTES
from plataforma_datos.orquestacion.claves_almacen_s3 import MAX_INFORME_DIAGNOSTICO
from plataforma_datos.orquestacion.diagnostico_tras_rechazo import _leer
from plataforma_datos.orquestacion.identidad_diagnostico import (
    VERSION_PORTABLE,
    identidad_del_informe,
    validar_informe,
)


class SinCopiaIntegra(ValueError):
    """El diagnóstico previo no tiene una generación recuperable referenciada."""


@dataclass(frozen=True)
class InformeArchivado:
    """Ficheros privados de entrada y huella del informe obtenida por separado."""

    informe: Path
    sha256: str
    recibo: Path


def _comprobar_checkout(revision: str) -> None:
    raiz = Path(__file__).resolve().parents[2]
    comando = ["git", "-C", str(raiz)]
    actual = subprocess.check_output(
        [*comando, "rev-parse", "HEAD"], stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL, timeout=5, text=True
    ).strip()
    if actual != revision:
        raise ValueError("Revisión distinta del informe")
    subprocess.run(
        [*comando, "diff", "--quiet", "HEAD", "--"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        stdin=subprocess.DEVNULL,
        timeout=5,
        check=True,
    )


def preparar_continuacion(archivo: InformeArchivado, candidato: Path, revision: str, dia: str) -> tuple[Path, dict]:
    """Comprueba la generación local antes de que pueda reutilizarse un resultado anterior.

    Returns:
        Ruta comprobada del candidato e informe ligado al checkout, el recibo y los datos reconstruidos.

    Raises:
        SinCopiaIntegra: Si falta una referencia portable a la generación.
        ValueError: Si una identidad o huella no coincide.
    """
    contenido = _leer(archivo.informe, MAX_INFORME_DIAGNOSTICO)
    if hashlib.sha256(contenido).hexdigest() != archivo.sha256:
        raise ValueError("Informe distinto del archivado")
    previo = validar_informe(contenido)
    if previo["version"] != VERSION_PORTABLE:
        raise SinCopiaIntegra
    if previo["revisionCodigo"] != revision or previo["dia"] != dia:
        raise ValueError("El informe pertenece a otra revisión o día")
    identidad = previo["rechazo"]
    recibo = _leer(archivo.recibo, MAX_RECIBO_BYTES)
    generacion = identidad["generacion"]
    if identidad != identidad_del_informe(identidad["runId"], recibo, generacion):
        raise ValueError("Recibo distinto del archivado")
    if generacion is None:
        raise SinCopiaIntegra
    _comprobar_checkout(revision)
    raiz = candidato.resolve(strict=True)
    _, serializado = gen.serializar_inventario(raiz, revision, gen._seleccion(raiz))
    if hashlib.sha256(serializado.encode("utf-8")).hexdigest() != generacion["sha256Manifiesto"]:
        raise ValueError("Generación local distinta de la referenciada")
    return raiz, previo
