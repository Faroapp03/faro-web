"""Plazo de escritura y diagnóstico privado del transporte HTTPS de mantenimiento con urllib3."""

from __future__ import annotations

import time
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Literal

import urllib3
from urllib3.connection import HTTPSConnection
from urllib3.connectionpool import HTTPSConnectionPool
from urllib3.exceptions import HTTPError
from urllib3.response import HTTPResponse

from plataforma_datos.orquestacion import diario_mantenimiento as diario


@dataclass(slots=True)
class _Peticion:
    plazo: float
    escritura_s: float
    tramo: str = "preparar-conexion"


_ACTIVA: ContextVar[_Peticion | None] = ContextVar("transporte_mantenimiento", default=None)


class _Conexion(HTTPSConnection):
    """El pool ya comprobó TLS antes de enviar y ajusta la lectura después de enviar."""

    def send(self, data: object) -> None:
        """Acota cada escritura por la fase compartida, también al reutilizar una conexión.

        Raises:
            TimeoutError: Se agotó el plazo absoluto antes de enviar este bloque.
        """
        actual = _ACTIVA.get()
        if actual is not None and self.sock is not None:
            actual.tramo = "enviar-peticion"
            restante = actual.plazo - time.monotonic()
            if restante <= 0:
                raise TimeoutError
            self.sock.settimeout(min(actual.escritura_s, restante))
        super().send(data)

    def getresponse(self) -> HTTPResponse:
        """Marca el momento en que urllib3 ya espera las cabeceras, incluso tras un cierre del servidor.

        Returns:
            La respuesta original con su conexión y reglas de lectura.
        """
        actual = _ACTIVA.get()
        if actual is not None:
            actual.tramo = "esperar-cabeceras"
        return super().getresponse()


class _Pool(HTTPSConnectionPool):
    ConnectionCls = _Conexion


def configurar(gestor: urllib3.PoolManager) -> None:
    """Instala la conexión solo en este cliente sin alterar otros gestores, TLS ni reintentos."""
    gestor.pool_classes_by_scheme = {**gestor.pool_classes_by_scheme, "https": _Pool}


@contextmanager
def observar(plazo: float, escritura_s: float, servicio: Literal["autoridad", "oidc"]) -> Iterator[None]:
    """Acota el envío y registra la última operación observada cuando las cabeceras no llegan.

    Yields:
        Una petición urllib3 sin reenvíos.

    Raises:
        HTTPError: Falló el intercambio HTTP antes de entregar las cabeceras.
        OSError: El transporte no pudo completar la operación.
    """
    actual = _Peticion(plazo, escritura_s)
    token = _ACTIVA.set(actual)
    try:
        yield
    except (HTTPError, OSError):
        diario.anotar("transporte-http", "sin-respuesta", servicio=servicio, tramo=actual.tramo)
        raise
    finally:
        _ACTIVA.reset(token)


def leer_bloque(respuesta: HTTPResponse, maximo: int, servicio: str, espera: float) -> bytes:
    """Lee un bloque ya autorizado por su estado HTTP.

    Returns:
        Los bytes sin descodificar.

    Raises:
        HTTPError: Falló la lectura de la respuesta.
        OSError: El socket no devolvió el bloque.
    """
    try:
        conexion = respuesta.connection
        if conexion is not None and conexion.sock is not None:
            conexion.sock.settimeout(espera)
        return respuesta.read1(maximo, decode_content=False)
    except (HTTPError, OSError):
        diario.anotar("transporte-http", "sin-respuesta", servicio=servicio, tramo="leer-cuerpo", http=respuesta.status)
        raise
