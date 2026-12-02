"""Diagnóstico cerrado de lecturas del manifiesto, sin URL, cuerpos, UUID ni huellas."""

import re
from collections.abc import Iterator
from contextlib import contextmanager
from http import HTTPStatus
from typing import Any

from urllib3.exceptions import HTTPError

from plataforma_datos.orquestacion import diario_mantenimiento as diario
from plataforma_datos.orquestacion.errores_mantenimiento import ErrorMantenimiento, ServidorSinRespuesta

ERROR = "No se ha confirmado la operación de mantenimiento."
CATEGORIAS = frozenset(
    {
        "http",
        "codificacion",
        "longitud",
        "cuerpo",
        "tipo",
        "forma",
        "version-distinta",
        "huella-distinta",
        "origen-distinto",
        "version-servida-distinta",
        "version-no-indicada",
        "plazo",
        "transporte",
    }
)
HTTP_MINIMO = 100
HTTP_MAXIMO = 599
CANALES = frozenset({"publico", "prueba"})
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
SHA = re.compile(r"[0-9a-f]{64}")


class VersionDesfasada(ErrorMantenimiento):
    """Una prueba bien formada se respondió desde otra versión, sin afirmar integridad de la esperada."""


def registrar(categoria: str, canal: str, *, http: int | None = None) -> None:
    """Guarda únicamente categorías y estado numérico de listas cerradas.

    Raises:
        ValueError: Si un código no pertenece a la lista cerrada.
    """
    if categoria not in CATEGORIAS or canal not in CANALES:
        raise ValueError("Categoría de manifiesto no admitida")
    if http is not None and (type(http) is not int or not HTTP_MINIMO <= http <= HTTP_MAXIMO):
        raise ValueError("Estado HTTP no admitido")
    datos: dict[str, object] = {"categoria": categoria, "canal": canal}
    if http is not None:
        datos["http"] = http
    diario.anotar("manifiesto-web", "rechazado", **datos)


def portal_privado() -> None:
    """Anota que el portal exige la prueba OIDC, sin copiar sus cabeceras."""
    diario.anotar("manifiesto-web", "portal-privado", canal="publico", http=int(HTTPStatus.FORBIDDEN))


def exigir(condicion: bool, categoria: str, canal: str, *, http: int | None = None) -> None:
    """Anota una categoría cerrada antes de rechazar sin reproducir datos observados.

    Raises:
        ErrorMantenimiento: Si la condición no se cumple.
    """
    if not condicion:
        registrar(categoria, canal, http=http)
        raise ErrorMantenimiento(ERROR)


def exigir_lectura(condicion: bool, categoria: str, *, manifiesto: bool) -> None:
    """Comparte la validación del lector y solo anota si pertenece a la prueba de manifiesto.

    Raises:
        ErrorMantenimiento: Si la condición no se cumple.
    """
    if manifiesto:
        exigir(condicion, categoria, "prueba")
    elif not condicion:
        raise ErrorMantenimiento(ERROR)


def prueba(datos: dict[str, Any], version: str, huella: str) -> None:
    """Comprueba la forma y distingue un origen desfasado de un desacuerdo de integridad.

    Raises:
        ErrorMantenimiento: Si la respuesta o su huella no son admisibles.
        VersionDesfasada: Si la respuesta identifica otra versión bien formada.
    """
    valida = (
        set(datos) == {"version", "versionId", "sha256ManifiestoWeb"}
        and type(datos["version"]) is int
        and datos["version"] == 1
        and isinstance(datos["versionId"], str)
        and UUID.fullmatch(datos["versionId"]) is not None
        and isinstance(datos["sha256ManifiestoWeb"], str)
        and SHA.fullmatch(datos["sha256ManifiestoWeb"]) is not None
    )
    exigir(valida, "forma", "prueba")
    if datos["versionId"] != version:
        registrar("version-distinta", "prueba")
        raise VersionDesfasada(ERROR)
    exigir(datos["sha256ManifiestoWeb"] == huella, "huella-distinta", "prueba")


@contextmanager
def lectura_publica() -> Iterator[None]:
    """Clasifica plazo y transporte sin registrar datos de la excepción.

    Raises:
        ServidorSinRespuesta: Si vence el plazo.
        HTTPError: Si falla el transporte HTTP.
        OSError: Si falla el transporte del sistema.
    """
    try:
        yield
    except ServidorSinRespuesta:
        registrar("plazo", "publico")
        raise
    except (HTTPError, OSError):
        registrar("transporte", "publico")
        raise
