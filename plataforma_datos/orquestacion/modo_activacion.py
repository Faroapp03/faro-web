"""Fija una sola elección de protocolo por ejecución antes de activar ningún servicio."""

import json
from typing import Any

from plataforma_datos.orquestacion.almacen_trabajos import MAX_CONTROL_BYTES, RUN, UUID, AlmacenTrabajos
from plataforma_datos.orquestacion.consumidor_activacion import Consumidor
from plataforma_datos.orquestacion.contrato_activacion import ErrorActivacion, exigir, texto
from plataforma_datos.orquestacion.controles_confirmados import escribir_confirmado


def fijar_modo(consumidor: Consumidor, almacen: AlmacenTrabajos, *, doble: bool, modo: str) -> None:
    """Fija modo por creación condicional, y respeta recuperaciones anteriores sin marca.

    La ausencia solo es 404; toda otra falta de lectura detiene. La ejecución doble no puede adoptar una
    reserva previa sin marca. Una escritura ambigua se reconoce únicamente con lectura exacta.

    Raises:
        ErrorActivacion: Si la ejecución ya quedó ligada a otro protocolo o falta la marca de doble.
    """
    referencia = consumidor.referencia()
    clave, contenido = _marca(referencia, doble)
    lectura = almacen.leer_control(clave, MAX_CONTROL_BYTES)
    if lectura is not None:
        if lectura[0] != contenido:
            raise ErrorActivacion("La ejecución ya fijó otro modo de activación.")
        return
    actual: Any = consumidor.estado["ultimaActivacion"]
    previo_propio = (
        type(actual) is dict
        and type(actual.get("trabajo")) is dict
        and all(actual["trabajo"].get(k) == v for k, v in referencia.items())
    )
    if previo_propio or modo != "activar":
        if doble:
            raise ErrorActivacion("Una reserva anterior sin marca no admite el protocolo de dos ranuras.")
        return
    escribir_confirmado(clave, contenido, None, almacen)


def _marca(referencia: dict[str, Any], doble: bool) -> tuple[str, bytes]:
    texto(referencia["solicitudId"], UUID)
    texto(referencia["runId"], RUN)
    revision = referencia["revisionReserva"]
    exigir(type(revision) is int and 0 < revision <= 2**53 - 1)
    clave = f"modo-activacion/v1/{referencia['solicitudId']}/{revision}/{referencia['runId']}.json"
    documento = {"version": 1, **referencia, "modo": "dos-ranuras" if doble else "nativo"}
    return clave, (json.dumps(documento, sort_keys=True, separators=(",", ":")) + "\n").encode()


def comprobar_reintento_nativo(trabajo: dict[str, Any], almacen: AlmacenTrabajos) -> None:
    """Una reanudación nativa nunca adopta un trabajo abandonado marcado como doble.

    Raises:
        ErrorActivacion: Si el modo anterior no es nativo.
    """
    referencia = {k: trabajo[k] for k in ("solicitudId", "revisionReserva", "runId")}
    clave, contenido = _marca(referencia, False)
    lectura = almacen.leer_control(clave, MAX_CONTROL_BYTES)
    if lectura is not None and lectura[0] != contenido:
        raise ErrorActivacion("El trabajo abandonado está fijado a otro modo de activación.")
