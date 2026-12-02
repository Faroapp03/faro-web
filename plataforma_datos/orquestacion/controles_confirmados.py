"""Controles del almacén privado escritos con condición y confirmados por una lectura exacta.

Un control (la referencia de mantenimiento, el índice de un trabajo, un diario archivado) se escribe con un PUT
condicionado y solo cuenta como escrito cuando una lectura posterior devuelve exactamente sus bytes. Distinguir un
almacén que no respondió de otro valor ya confirmado decide si quien escribe puede repetir o debe detenerse.
"""

from __future__ import annotations

import tempfile
from pathlib import Path
from typing import TYPE_CHECKING, Protocol

from plataforma_datos.orquestacion.almacen_s3 import ERROR_DISPONIBILIDAD, AlmacenS3NoDisponible, causa_de_espacio_local
from plataforma_datos.orquestacion.contrato_de_trabajos import ERROR, AlmacenTrabajoInvalido

if TYPE_CHECKING:
    from plataforma_datos.orquestacion.almacen_generaciones import AlmacenGeneraciones

MAX_CONTROL_BYTES = 8192


class ConflictoReferencia(AlmacenTrabajoInvalido):
    """Otro valor confirmado impide avanzar esta referencia; nunca se revierte."""


class AlmacenDeControles(Protocol):
    """Lectura y escritura condicionada de los controles cerrados del almacén."""

    def leer_control(self, clave: str, bytes_maximos: int) -> tuple[bytes, str] | None:
        """Lee íntegro y acotado; None significa exclusivamente objeto inexistente, no fallo de transporte."""
        ...

    def guardar_control(self, clave: str, contenido: bytes, etag_esperado: str | None) -> bool:
        """PUT condicional: None crea con IfNoneMatch; ETag compara con IfMatch; False solo ante 412."""
        ...


def escribir_confirmado(
    clave: str,
    contenido: bytes,
    etag: str | None,
    almacen: AlmacenDeControles,
    *,
    bytes_maximos: int = MAX_CONTROL_BYTES,
) -> None:
    """Escribe un control condicionalmente: crea si `etag` es None y, si no, exige ese ETag (If-Match).

    Una respuesta perdida no implica fallo de la escritura; solo la lectura exacta posterior la confirma. Si el almacén
    no respondió y la lectura no muestra esos bytes, no hay conflicto que afirmar: el almacén no estaba disponible, y
    quien escribe puede repetir (`diario_mantenimiento.conservar_con_reintento`).

    Raises:
        AlmacenS3NoDisponible: Si el almacén no respondió a la escritura y la clave no contiene esos bytes.
        ConflictoReferencia: Si la escritura respondió y la clave no contiene exactamente esos bytes.
    """
    sin_respuesta: AlmacenS3NoDisponible | None = None
    try:
        almacen.guardar_control(clave, contenido, etag)
    except AlmacenS3NoDisponible as error:
        sin_respuesta = error
    except OSError:
        # Otra respuesta incierta: la lectura decide igual, y sin ella el resultado es un conflicto.
        pass
    lectura = almacen.leer_control(clave, bytes_maximos)
    if lectura is not None and lectura[0] == contenido:
        return
    if sin_respuesta is not None:
        raise AlmacenS3NoDisponible(ERROR_DISPONIBILIDAD) from sin_respuesta
    raise ConflictoReferencia(ERROR)


def _objeto_confirmado(almacen: AlmacenGeneraciones, clave: str, sha256: str, tamano: int) -> bool:
    with tempfile.TemporaryDirectory(prefix=".acuse-objeto-") as nombre:
        prueba = Path(nombre) / "objeto"
        try:
            almacen.recuperar(clave, prueba, sha256, tamano)
        except FileNotFoundError:
            return False
        if prueba.stat().st_size != tamano:
            raise ConflictoReferencia(ERROR)
    return True


def guardar_objeto_confirmado(almacen: AlmacenGeneraciones, clave: str, origen: Path, sha256: str, tamano: int) -> None:
    """Concilia una escritura incierta por huella y solo repite una vez tras un 404 acreditado.

    Un GET íntegro acredita el objeto, incluso si se perdió el acuse. Una lectura incierta o unos bytes
    distintos conservan el fallo. La única repetición usa la misma clave y el mismo PUT condicional.

    Raises:
        AlmacenS3NoDisponible: Si la repetición no se confirma y el objeto sigue ausente.
    """
    for ultimo in (False, True):
        try:
            almacen.guardar(clave, origen, sha256, tamano)
        except AlmacenS3NoDisponible as error:
            # La comprobación remota necesita otra copia local en el mismo disco lleno.
            if causa_de_espacio_local(error) is not None:
                raise
            if _objeto_confirmado(almacen, clave, sha256, tamano):
                return
            if ultimo:
                raise
        else:
            return
