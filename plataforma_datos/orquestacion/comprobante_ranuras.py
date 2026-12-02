"""Conserva la pareja exacta confirmada por la autoridad antes del primer efecto."""

import hashlib
import json
from pathlib import Path
from typing import Any

from plataforma_datos.orquestacion.almacen_trabajos import MAX_CONTROL_BYTES, AlmacenTrabajos
from plataforma_datos.orquestacion.cliente_ranuras import ClienteRanuras
from plataforma_datos.orquestacion.consumidor_activacion import Consumidor
from plataforma_datos.orquestacion.contrato_activacion import exigir, json_estricto
from plataforma_datos.orquestacion.controles_confirmados import escribir_confirmado


def conservar_comprobante(
    consumidor: Consumidor, cliente: ClienteRanuras, almacen: AlmacenTrabajos, ancla: dict[str, Any], montaje: Path
) -> None:
    """Relee el ancla OIDC, coteja el manifiesto y crea un control inmutable por ejecución."""
    referencia = consumidor.referencia()
    estado = cliente.leer(referencia)
    exigir(estado is not None and estado["ancla"] == ancla)
    archivo = montaje / "pareja.json"
    exigir(archivo.is_file() and not archivo.is_symlink() and archivo.stat().st_size <= MAX_CONTROL_BYTES)
    contenido = archivo.read_bytes()
    exigir(hashlib.sha256(contenido).hexdigest() == ancla["sha256Pareja"])
    pareja = json_estricto(contenido)
    documento = {"version": 1, **referencia, "ancla": ancla, "pareja": pareja}
    serial = (json.dumps(documento, sort_keys=True, separators=(",", ":"), ensure_ascii=True) + "\n").encode()
    exigir(len(serial) <= MAX_CONTROL_BYTES)
    clave = (
        f"pareja-activacion/v1/{referencia['solicitudId']}/{referencia['revisionReserva']}/{referencia['runId']}.json"
    )
    existente = almacen.leer_control(clave, MAX_CONTROL_BYTES)
    if existente is not None:
        exigir(existente[0] == serial)
        return
    escribir_confirmado(clave, serial, None, almacen)


def conservar_retorno(
    consumidor: Consumidor,
    cliente: ClienteRanuras,
    almacen: AlmacenTrabajos,
    ancla: dict[str, Any],
    progreso: dict[str, Any],
) -> None:
    """Guarda la fachada intermedia confirmada antes de cambiar el selector."""
    referencia = consumidor.referencia()
    estado = cliente.leer(referencia)
    exigir(estado is not None and estado["ancla"] == ancla and estado["progreso"] == progreso)
    exigir(progreso["fase"] == "principal-intermedio-confirmado")
    actual = consumidor.actual
    documento = {
        "version": 1,
        **referencia,
        "sha256Pareja": ancla["sha256Pareja"],
        "ranura": ancla["ranura"],
        "versionId": progreso["versionIntermedia"],
        "deploymentId": progreso["deploymentIntermedio"],
        "versionIdCursos": actual["versionIdCursos"],
        "deploymentIdCursos": actual["deploymentIdCursos"],
    }
    serial = (json.dumps(documento, sort_keys=True, separators=(",", ":")) + "\n").encode()
    clave = (
        f"retorno-activacion/v1/{referencia['solicitudId']}/{referencia['revisionReserva']}/{referencia['runId']}.json"
    )
    existente = almacen.leer_control(clave, MAX_CONTROL_BYTES)
    if existente is not None:
        exigir(existente[0] == serial)
        return
    escribir_confirmado(clave, serial, None, almacen)
