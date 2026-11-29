"""Inventario de transporte v2 de una generación. Cada SHA de contenido referencia un tramo de un objeto.

Las filas binarias siguen el orden de SHA de los contenidos únicos del manifiesto auténtico. Cada fila
fija el SHA del bloque, su tamaño y el inicio del miembro. Longitud, huella de miembro y rutas se
obtienen exclusivamente del manifiesto. La restauración no necesita el manifiesto ni el índice de la
generación anterior, pero sí sus bloques: un bloque referido por un índice v2 pertenece también a esa
generación y no se puede retirar mientras ella se conserve.

Solo escribe este formato quien recibe la generación anterior de forma explícita (`guardar`). La lectura
(`recuperar_si_existe`) se consulta cuando el marcador no tiene índice v1.
"""

from __future__ import annotations

import hashlib
import re
import struct
import tempfile
from collections import defaultdict
from collections.abc import Iterator
from contextlib import nullcontext
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any, NamedTuple

from plataforma_datos.orquestacion import bloques_almacen as v1

if TYPE_CHECKING:
    from plataforma_datos.orquestacion.almacen_generaciones import AlmacenGeneraciones

FILA = struct.Struct(">32sQQ")
HUELLA = re.compile(rb"[0-9a-f]{64}")


class Posicion(NamedTuple):
    """Ubicación del cuerpo en un bloque inmutable."""

    bloque: str
    bytes_bloque: int
    inicio: int


class Inventario(NamedTuple):
    """Marcador de la generación y contenidos del manifiesto ya admitido."""

    marcador: str
    contenidos: list[v1.Contenido]


@dataclass
class Transferencia:
    """Recursos exclusivos de una sola transferencia."""

    almacen: AlmacenGeneraciones
    temporal: Path


def _clave(marcador: str) -> str:
    return "agrupaciones/v2/" + marcador.removesuffix(".json") + ".sha256"


def _grupos(
    contenidos: list[v1.Contenido], posiciones: dict[str, Posicion]
) -> dict[str, list[tuple[v1.Contenido, Posicion]]]:
    grupos: dict[str, list[tuple[v1.Contenido, Posicion]]] = defaultdict(list)
    for c in contenidos:
        if (posicion := posiciones.get(c.sha256)) is not None:
            grupos[posicion.bloque].append((c, posicion))
    return grupos


def _leer_v2(inventario: Inventario, t: Transferencia) -> dict[str, Posicion] | None:
    lectura = t.almacen.leer_control(_clave(inventario.marcador), v1.BYTES_SHA * 2)
    if lectura is None:
        return None
    v1._exigir(HUELLA.fullmatch(lectura[0]) is not None)
    huella = lectura[0].decode("ascii")
    esperado = len(inventario.contenidos) * FILA.size
    ruta = t.temporal / "indice-v2"
    v1._recuperar_blob(t.almacen, ruta, huella, esperado)
    cuerpo = ruta.read_bytes()
    ruta.unlink()
    v1._exigir(len(cuerpo) == esperado and hashlib.sha256(cuerpo).hexdigest() == huella)
    posiciones = {}
    for c, (objeto, total, inicio) in zip(inventario.contenidos, FILA.iter_unpack(cuerpo), strict=True):
        v1._exigir(inicio + c.tamano <= total)
        v1._exigir(total <= v1.BYTES_BLOQUE or (inicio == 0 and total == c.tamano and objeto.hex() == c.sha256))
        posiciones[c.sha256] = Posicion(objeto.hex(), total, inicio)
    for miembros in _grupos(inventario.contenidos, posiciones).values():
        _exigir_tramos(miembros)
    return posiciones


def _exigir_tramos(miembros: list[tuple[v1.Contenido, Posicion]]) -> None:
    total = miembros[0][1].bytes_bloque
    # Acota la amplificación aun si el almacén entrega un índice adverso apuntando a objetos válidos.
    v1._exigir(total <= 2 * sum(c.tamano for c, _ in miembros))
    # Dos empaquetados históricos pueden dar el mismo objeto: dos miembros concatenados pueden
    # ser también un archivo independiente. Sus rangos se pueden solapar si cada SHA se verifica.
    v1._exigir(all(p.bytes_bloque == total and p.inicio + c.tamano <= total for c, p in miembros))


def _ubicaciones_anteriores(inventario: Inventario, t: Transferencia) -> dict[str, Posicion]:
    # El mismo orden que la lectura: primero el índice v1, cuyos bloques son todos de esa generación.
    lectura = t.almacen.leer_control(v1._clave_indice(inventario.marcador), v1.BYTES_SHA * 2)
    if lectura is None:
        # Sin ningún índice, una base antigua de blobs individuales podría exigir decenas de miles de lecturas
        # de prueba: no se reutiliza nada de ella.
        return _leer_v2(inventario, t) or {}
    grupos = v1._grupos(inventario.contenidos)
    ruta = t.temporal / "indice-v1"
    indice = v1._leer_indice(ruta, lectura[0], len(grupos), t.almacen)
    posiciones = {
        c.sha256: Posicion(c.sha256, c.tamano, 0) for c in inventario.contenidos if c.tamano >= v1.BYTES_BLOQUE
    }
    for i, grupo in enumerate(grupos):
        huella = indice[i * v1.BYTES_SHA : (i + 1) * v1.BYTES_SHA].hex()
        total = sum(c.tamano for c in grupo)
        inicio = 0
        for c in grupo:
            posiciones[c.sha256] = Posicion(huella, total, inicio)
            inicio += c.tamano
    return posiciones


def _leer_miembros(
    t: Transferencia, miembros: list[tuple[v1.Contenido, Posicion]], destino: Path | None = None
) -> None:
    bloque = t.temporal / "bloque-leido"
    _, ubicacion = miembros[0]
    v1._recuperar_blob(t.almacen, bloque, ubicacion.bloque, ubicacion.bytes_bloque)
    v1._exigir(bloque.stat().st_size == ubicacion.bytes_bloque and v1._hash(bloque) == ubicacion.bloque)
    with bloque.open("rb") as archivo:
        for c, posicion in sorted(miembros, key=lambda par: par[1].inicio):
            archivo.seek(posicion.inicio)
            contexto = v1._destino(destino, c.rutas[0]).open("xb") if destino is not None else nullcontext(None)
            with contexto as salida:
                v1._copiar_miembro(archivo, salida, c)
            if destino is not None:
                v1._duplicados(destino, c)
    bloque.unlink()


def _lotes(nuevos: list[v1.Contenido]) -> Iterator[list[v1.Contenido]]:
    """Agrupa solo cuerpos nuevos hasta la cota. Las posiciones explícitas permiten llenar cada objeto.

    Yields:
        Grupos ordenados sin archivos grandes, que viajan por su propio SHA.
    """
    grupo = []
    total = 0
    for c in nuevos:
        if c.tamano >= v1.BYTES_BLOQUE:
            continue
        if grupo and total + c.tamano > v1.BYTES_BLOQUE:
            yield grupo
            grupo, total = [], 0
        grupo.append(c)
        total += c.tamano
    if grupo:
        yield grupo


def _guardar_nuevos(t: Transferencia, base: Path, nuevos: list[v1.Contenido]) -> dict[str, Posicion]:
    posiciones = {}
    for c in nuevos:
        if c.tamano >= v1.BYTES_BLOQUE:
            t.almacen.guardar(f"blobs/{c.sha256}", base / c.rutas[0], c.sha256, c.tamano)
            posiciones[c.sha256] = Posicion(c.sha256, c.tamano, 0)
    for grupo in _lotes(nuevos):
        bloque = t.temporal / "bloque-nuevo"
        with bloque.open("xb") as salida:
            for c in grupo:
                v1._copiar_origen(base / c.rutas[0], salida, c)
        huella, total = v1._hash(bloque), bloque.stat().st_size
        t.almacen.guardar(f"blobs/{huella}", bloque, huella, total)
        bloque.unlink()
        inicio = 0
        for c in grupo:
            posiciones[c.sha256] = Posicion(huella, total, inicio)
            inicio += c.tamano
    return posiciones


def _guardar_desde_base(t: Transferencia, base: Path, inventario: Inventario, anterior: Inventario) -> None:
    previas = _ubicaciones_anteriores(anterior, t)
    posiciones = {}
    for miembros in _grupos(inventario.contenidos, previas).values():
        if sum(c.tamano for c, _ in miembros) * 2 < miembros[0][1].bytes_bloque:
            continue
        _exigir_tramos(miembros)
        # Cotejo independiente de cada bloque remoto y cada tramo usado, también si el SHA ya se leyó al restaurar.
        _leer_miembros(t, miembros)
        for c, posicion in miembros:
            v1._copiar_origen(base / c.rutas[0], None, c)
            posiciones[c.sha256] = posicion
    nuevos = [c for c in inventario.contenidos if c.sha256 not in posiciones]
    posiciones.update(_guardar_nuevos(t, base, nuevos))
    ruta = t.temporal / "indice-nuevo"
    with ruta.open("xb") as archivo:
        for c in inventario.contenidos:
            posicion = posiciones[c.sha256]
            archivo.write(FILA.pack(bytes.fromhex(posicion.bloque), posicion.bytes_bloque, posicion.inicio))
    huella = v1._hash(ruta)
    t.almacen.guardar(f"blobs/{huella}", ruta, huella, ruta.stat().st_size)
    clave = _clave(inventario.marcador)
    t.almacen.guardar_control(clave, huella.encode("ascii"), None)
    lectura = t.almacen.leer_control(clave, v1.BYTES_SHA * 2)
    v1._exigir(lectura is not None)
    if lectura[0] != huella.encode("ascii"):
        # Un escritor concurrente pudo escoger otros bloques válidos para el mismo manifiesto.
        _comprobar_existente(t, inventario)


def _comprobar_existente(t: Transferencia, inventario: Inventario) -> None:
    posiciones = _leer_v2(inventario, t)
    v1._exigir(posiciones is not None)
    for miembros in _grupos(inventario.contenidos, posiciones).values():
        _leer_miembros(t, miembros)


def inventario(marcador: str, archivos: list[dict[str, Any]]) -> Inventario:
    """Devuelve las identidades únicas en el orden exacto de las filas del índice.

    Returns:
        Marcador y contenidos ordenados por SHA.
    """
    return Inventario(marcador, sorted(v1._contenidos(archivos), key=lambda c: c.sha256))


def guardar(base: Path, actual: Inventario, anterior: Inventario, almacen: AlmacenGeneraciones) -> None:
    """Conserva por rangos desde la generación anterior y confirma el índice antes de que se guarde el marcador.

    Un índice v2 ya confirmado para este marcador no se reescribe: se leen y cotejan de nuevo todos sus tramos.
    """
    with tempfile.TemporaryDirectory(prefix=".rangos-de-generacion-") as nombre:
        t = Transferencia(almacen, Path(nombre))
        if almacen.leer_control(_clave(actual.marcador), v1.BYTES_SHA * 2) is not None:
            _comprobar_existente(t, actual)
        else:
            _guardar_desde_base(t, base, actual, anterior)


def recuperar_si_existe(base: Path, actual: Inventario, almacen: AlmacenGeneraciones) -> bool:
    """Extrae todos los cuerpos y coteja cada SHA antes de que el llamador promueva el destino.

    Returns:
        True con un índice v2 comprobado. Solo su ausencia confirmada permite leer el formato de blobs individuales.
    """
    with tempfile.TemporaryDirectory(prefix=".rangos-de-generacion-", dir=base.parent) as nombre:
        t = Transferencia(almacen, Path(nombre))
        posiciones = _leer_v2(actual, t)
        if posiciones is None:
            return False
        for miembros in _grupos(actual.contenidos, posiciones).values():
            _leer_miembros(t, miembros, base)
    return True
