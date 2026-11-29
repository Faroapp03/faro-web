"""Memoria de veredictos de la auditoría de vigencia entre las instantáneas de una misma composición.

Una composición audita la historia de vigencia de muchas instantáneas casi iguales. La auditoría de una unidad solo
lee sus filas de observaciones, revisiones y evaluaciones, y los nodos de contenido compartido que citan; con las
mismas filas, los mismos nodos y el mismo código, su veredicto es el mismo. Esta memoria recuerda las unidades que
ya pasaron la auditoría completa y, en la instantánea siguiente, solo se saltan las que conservan su clave:

- todas las columnas de todas las filas de la unidad en las tres tablas (`TABLAS_DE_UNIDAD`);
- los nodos de `contenidos_vigencia` que existían cuando se auditó (un prefijo de la tabla, que solo crece): si uno
  cambia o desaparece, se olvidan todos los veredictos;
- la firma del código de la admisión: si cambia, se olvidan todos los veredictos.

Solo se recuerdan veredictos favorables, nunca un rechazo. La memoria vive dentro del proceso y de una composición
(`memoria`): no se guarda en disco ni pasa a otro proceso. El esquema, las identidades y los cambios de decisión se
comprueban en cada instantánea, fuera de la memoria (`unidades_vigencia.verificar_historia_de_vigencia`).

`FARO_COMPOSICION_SIN_MEMORIA=si` la desactiva, para componer de vez en cuando auditándolo todo y contrastar.
"""

import hashlib
import os
import sqlite3
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field

TABLAS_DE_UNIDAD = ("observaciones_vigencia", "revisiones_observaciones_vigencia", "evaluaciones_vigencia")
VARIABLE = "FARO_COMPOSICION_SIN_MEMORIA"
SI = "si"


def desactivada(entorno: Mapping[str, str] = os.environ) -> bool:
    """Si la composición debe auditarlo todo, sin memoria de veredictos ni de coberturas.

    Args:
        entorno: Las variables del proceso.

    Returns:
        True si el interruptor pide una composición completa de contraste.

    Raises:
        ValueError: Si la variable existe con otro valor: un interruptor mal escrito no se ignora.
    """
    valor = entorno.get(VARIABLE)
    if valor is None:
        return False
    if valor != SI:
        raise ValueError(f"{VARIABLE} solo admite el valor «{SI}»")
    return True


@dataclass
class _Memoria:
    """Lo verificado en una composición: el código que lo auditó, el prefijo de contenidos y las claves correctas."""

    firma: str | None = None
    contenidos: tuple[int, str] | None = None
    correctas: dict[str, bytes] = field(default_factory=dict)
    verificadas: int = 0
    reutilizadas: int = 0


_activa: ContextVar[_Memoria | None] = ContextVar("veredictos_vigencia", default=None)


@contextmanager
def memoria() -> Iterator[None]:
    """Conserva los veredictos durante una composición y los descarta al salir; nada, si está desactivada."""
    token = _activa.set(None if desactivada() else _Memoria())
    try:
        yield
    finally:
        _activa.reset(token)


def recuento() -> tuple[int, int]:
    """Cuántas unidades se han auditado de verdad y cuántas se han reutilizado en la memoria activa.

    Returns:
        Auditorías reales y reutilizaciones; (0, 0) sin memoria activa.
    """
    activa = _activa.get()
    return (0, 0) if activa is None else (activa.verificadas, activa.reutilizadas)


def _bytes_fila(tabla: str, fila: sqlite3.Row) -> bytes:
    # repr de los nombres y los valores SQL (texto, enteros, reales, blobs o NULL) es exacto y distingue los tipos;
    # la longitud por delante impide que dos repartos distintos de filas den los mismos bytes.
    datos = repr((tabla, tuple(fila.keys()), tuple(fila))).encode()
    return len(datos).to_bytes(8, "big") + datos


def _firma_del_codigo() -> str:
    # Importación tardía: la admisión importa la auditoría, que importa este módulo.
    from plataforma_datos.cursos import admision_catalogo

    return hashlib.sha256(repr(sorted(admision_catalogo.firma_codigo().items())).encode()).hexdigest()


def _prefijo_de_contenidos(conexion: sqlite3.Connection, hasta: int | None) -> tuple[int, str, str | None]:
    """Huella de contenidos_vigencia completa y, si se pide, la del prefijo hasta un identificador.

    Returns:
        El mayor identificador, la huella completa y la del prefijo (None si el prefijo ya no termina ahí).
    """
    completa, prefijo, mayor = hashlib.sha256(), None, 0
    for fila in conexion.execute("SELECT * FROM contenidos_vigencia ORDER BY id"):
        if hasta is not None and prefijo is None and fila["id"] > hasta:
            prefijo = completa.hexdigest()
        completa.update(_bytes_fila("contenidos_vigencia", fila))
        mayor = fila["id"]
    if hasta is not None and prefijo is None:
        prefijo = completa.hexdigest() if mayor == hasta else None
    return mayor, completa.hexdigest(), prefijo


class Pasada:
    """Una auditoría de la historia sobre una instantánea, con o sin memoria activa."""

    def __init__(self, conexion: sqlite3.Connection) -> None:
        """Calcula las claves de esta instantánea y olvida lo recordado si cambiaron el código o los contenidos."""
        self.memoria = _activa.get()
        self.unidades: dict[str, bytes] = {}
        self.filas: dict[str, dict[str, int]] = {}
        if self.memoria is None:
            return
        firma = _firma_del_codigo()
        anterior = self.memoria.contenidos if self.memoria.firma == firma else None
        mayor, completa, prefijo = _prefijo_de_contenidos(conexion, None if anterior is None else anterior[0])
        if anterior is None or prefijo != anterior[1]:
            self.memoria.correctas.clear()
        self.memoria.firma, self.memoria.contenidos = firma, (mayor, completa)
        huellas: dict = {}
        for tabla in TABLAS_DE_UNIDAD:
            # Sin orden explícito: otro orden físico solo da otra clave y obliga a auditar de nuevo.
            for fila in conexion.execute("SELECT * FROM " + tabla):
                unidad = fila["unidad_clave"]
                huellas.setdefault(unidad, hashlib.sha256()).update(_bytes_fila(tabla, fila))
                recuentos = self.filas.setdefault(unidad, dict.fromkeys(TABLAS_DE_UNIDAD, 0))
                recuentos[tabla] += 1
        self.unidades = {unidad: huella.digest() for unidad, huella in huellas.items()}

    def ya_verificada(self, unidad: str) -> dict[str, int] | None:
        """Consulta la memoria de esta composición.

        Returns:
            Las filas de la unidad por tabla si todas pasaron ya la auditoría con estos mismos bytes; si no, None.
        """
        if self.memoria is None or unidad not in self.unidades:
            return None
        if self.memoria.correctas.get(unidad) != self.unidades[unidad]:
            return None
        self.memoria.reutilizadas += 1
        return self.filas[unidad]

    def recordar(self, unidad: str) -> None:
        """Recuerda la clave solo después de completar todas las comprobaciones de la unidad."""
        if self.memoria is not None and unidad in self.unidades:
            self.memoria.verificadas += 1
            self.memoria.correctas[unidad] = self.unidades[unidad]
