"""Recupera el resultado que el runner puede omitir al finalizar el job del candidato."""

import json
from collections.abc import Mapping

from plataforma_datos.orquestacion.almacen_s3 import AlmacenS3
from plataforma_datos.orquestacion.almacen_trabajos import recuperar_trabajo
from plataforma_datos.orquestacion.transferir_generacion import configuracion_privada


def resultado_del_run(entorno: Mapping[str, str]) -> str:
    """Lee el recibo íntegro del intento original y comprueba su revisión y acción.

    Returns:
        El veredicto de la lista cerrada que validó el lector de trabajos.

    Raises:
        ValueError: Si no hay recibo de la ejecución que pide la activación.
    """
    with AlmacenS3(configuracion_privada(entorno)) as almacen:
        registro = recuperar_trabajo(
            entorno["FARO_SOLICITUD_ID"], int(entorno["FARO_REVISION_RESERVA"]), entorno["GITHUB_RUN_ID"], almacen
        )
    if registro is None:
        raise ValueError("No consta el recibo del candidato.")
    indice, bruto = registro
    if (indice["revisionCodigo"], indice["accion"], indice["runAttempt"]) != (
        entorno["GITHUB_SHA"],
        entorno["FARO_ACCION"],
        "1",
    ):
        raise ValueError("El recibo no acredita esta revisión, acción e intento.")
    # recuperar_trabajo ya comprobó la tupla, los bytes, su SHA-256 y el esquema del recibo.
    return json.loads(bruto)["resultado"]
