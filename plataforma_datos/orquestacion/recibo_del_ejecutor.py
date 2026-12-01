"""Lectura estricta del recibo y resumen de su confirmación. Ambos se usan en la primera entrega y al reanudar."""

import json
from typing import Any

from plataforma_datos.orquestacion.almacen_trabajos import MAX_RECIBO_BYTES
from plataforma_datos.orquestacion.configuracion_ejecutor_operativo import (
    ERROR,
    ConfiguracionEjecutorOperativo,
    ErrorEjecucionOperativa,
    _exigir,
)


def _pares(pares: list[tuple[str, Any]]) -> dict[str, Any]:
    resultado = {}
    for clave, valor in pares:
        _exigir(clave not in resultado)
        resultado[clave] = valor
    return resultado


def _json(contenido: bytes) -> dict[str, Any]:
    def constante(_valor: str) -> None:
        raise ErrorEjecucionOperativa(ERROR)

    _exigir(type(contenido) is bytes and 0 < len(contenido) <= MAX_RECIBO_BYTES)
    valor = json.loads(contenido.decode("utf-8"), object_pairs_hook=_pares, parse_constant=constante)
    _exigir(type(valor) is dict)
    return valor


def _resumen(configuracion: ConfiguracionEjecutorOperativo, recibo: bytes, confirmacion: str) -> dict[str, Any]:
    _exigir(confirmacion in ("aplicado", "repetido"))
    return {
        "version": 1,
        "estado": confirmacion,
        "solicitudId": configuracion.solicitud_id,
        "revisionReserva": configuracion.revision_reserva,
        "runId": configuracion.run_id,
        "resultado": _json(recibo)["resultado"],
    }
