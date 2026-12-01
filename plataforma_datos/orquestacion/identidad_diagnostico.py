"""Identidad portable del informe privado y el rechazo que autoriza conservarlo."""

import hashlib
from datetime import date

from plataforma_datos.orquestacion.almacen_trabajos import MAX_RECIBO_BYTES, RUN
from plataforma_datos.orquestacion.claves_almacen_s3 import MAX_INFORME_DIAGNOSTICO
from plataforma_datos.orquestacion.contrato_de_trabajos import _entero, _json, exigir, hexa, objeto
from plataforma_datos.orquestacion.generacion_operativa import REVISION, SHA256

VERSION_PORTABLE = 2
CAMPOS_INFORME = {"version", "revisionCodigo", "dia", "seleccion", "estado", "terminado", "etapas"}


def identidad_del_informe(run: str, recibo: bytes, generacion: dict | None) -> dict:
    """Vincula al informe un rechazo concreto y su eventual copia íntegra.

    Returns:
        Identidad cerrada con el SHA exacto del recibo, sin copiar el recibo.
    """
    documento = _json(recibo, MAX_RECIBO_BYTES)
    exigir(documento.get("resultado") == "rechazado" and documento.get("error") == "actualizacion_no_admitida")
    resultado = {
        "runId": run,
        "runAttempt": "1",
        "revisionReserva": documento.get("revisionReserva"),
        "sha256Recibo": hashlib.sha256(recibo).hexdigest(),
        "generacion": generacion,
        "copia": "referenciada" if generacion is not None else "sin-copia-integra",
    }
    comprobar_identidad(resultado)
    return resultado


def comprobar_identidad(valor: object) -> None:
    """Comprueba la forma cerrada de la identidad portable."""
    informe = objeto(valor, "runId,runAttempt,revisionReserva,sha256Recibo,generacion,copia")
    hexa(informe["runId"], RUN)
    exigir(informe["runAttempt"] == "1")
    _entero(int(informe["runId"]), 1)
    _entero(informe["revisionReserva"], 1)
    hexa(informe["sha256Recibo"], SHA256)
    generacion = informe["generacion"]
    if generacion is None:
        exigir(informe["copia"] == "sin-copia-integra")
    else:
        exigir(informe["copia"] == "referenciada")
        objeto(generacion, "revisionCodigo,sha256Manifiesto")
        hexa(generacion["revisionCodigo"], REVISION)
        hexa(generacion["sha256Manifiesto"], SHA256)


def validar_informe(contenido: bytes) -> dict:
    """Abre el informe exacto, con soporte de lectura de la versión anterior.

    Returns:
        Informe privado de una ejecución completa o parcial.
    """
    informe = _json(contenido, MAX_INFORME_DIAGNOSTICO)
    version = informe.get("version")
    exigir(type(version) is int and version in (1, VERSION_PORTABLE))
    claves = CAMPOS_INFORME | ({"rechazo"} if version == VERSION_PORTABLE else set())
    exigir(set(informe) == claves)
    hexa(informe["revisionCodigo"], REVISION)
    exigir(isinstance(informe["dia"], str) and date.fromisoformat(informe["dia"]).isoformat() == informe["dia"])
    exigir(
        informe["seleccion"] == "todas"
        and informe["estado"] in ("correcto", "con-errores", "integridad")
        and type(informe["terminado"]) is bool
        and type(informe["etapas"]) is dict
    )
    if version == VERSION_PORTABLE:
        comprobar_identidad(informe["rechazo"])
        generacion = informe["rechazo"]["generacion"]
        exigir(generacion is None or generacion["revisionCodigo"] == informe["revisionCodigo"])
    return informe
