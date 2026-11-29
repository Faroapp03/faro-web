"""Archivo del registro de peticiones del ciclo en el almacén privado, por ejecución, intento y operación.

El motor deja junto al informe del ciclo, dentro del candidato, un JSONL con una línea por intento de cada petición a
una fuente (`comun/registro_de_peticiones.py`, `resumen_del_ritmo.adjuntar`). No forma parte de la generación: el
supervisor lo archiva aparte y comprimido, como su diario (un objeto por huella y un índice inmutable), y antes que
él, para que el diario archivado diga cómo fue. Es telemetría: si falta, no se puede leer, pasa del tope o el almacén
no lo confirma, se anota con un estado cerrado (`ESTADOS`) y la operación sigue.

Lo que se lee del candidato lo escribió otro proceso: solo archivos regulares con el nombre de un informe, sin seguir
enlaces y acotados. Quien lo muestra (`tabla`) vuelve a exigir la forma de cada línea y no imprime nada que no sea
un valor con la forma de su columna.

Uso, desde el supervisor: python -m plataforma_datos.orquestacion.ejecutar_mantenimiento peticiones RUN [--intento N]
[--servidor S] [--solo-protestas] [--solo-errores]
"""

import gzip
import hashlib
import io
import json
import os
import re
import stat
import tempfile
from pathlib import Path
from typing import Any, NamedTuple

from plataforma_datos.comun import registro_de_peticiones
from plataforma_datos.comun.ritmo_adaptativo import MOTIVOS_SIN_PROTESTA
from plataforma_datos.orquestacion import diario_mantenimiento as diario
from plataforma_datos.orquestacion.almacen_trabajos import RUN, AlmacenTrabajos
from plataforma_datos.orquestacion.archivo_diario import Ejecucion
from plataforma_datos.orquestacion.controles_confirmados import escribir_confirmado
from plataforma_datos.orquestacion.formas_del_diario import OPERACIONES
from plataforma_datos.orquestacion.piezas_de_la_actualizacion import CARPETA_DE_INFORMES

FASE = "archivo-peticiones"
# Cómo acaba el archivo del registro, tal como lo anota el diario.
ESTADOS = ("guardado", "ausente", "ilegible", "excede-tope", "pendiente")
# Tope de lo que se sube, ya comprimido, y de lo que se lee del candidato y se vuelve a expandir al leerlo.
MAX_COMPRIMIDO = 8 * 1024 * 1024
MAX_SIN_COMPRIMIR = 64 * 1024 * 1024
MAX_INDICE = 1024
MAX_HTTP = 599
PRIMER_ERROR_HTTP = 400
ANCHO_DE_RUTA = 60
NOMBRE = re.compile(r"\d{4}-\d{2}-\d{2}-\d{4}(?:\d{2})?\.peticiones\.jsonl")
_SHA256 = re.compile(r"[0-9a-f]{64}")
_PALABRA = re.compile(r"[A-Za-z][A-Za-z0-9_-]{0,63}")
_METODOS = ("GET", "POST")
# Decisiones con que se cierra un intento sin que el servidor haya protestado.
_SIN_PROTESTA = frozenset({*MOTIVOS_SIN_PROTESTA, "correcta", "redireccion", "interrumpida", "no-enviada"})
_COLUMNAS = ("HORA (UTC)", "SERVIDOR", "MÉTODO", "RUTA", "CÓDIGO", "BYTES", "DURACIÓN", "DECISIÓN", "ESCALÓN")


class RegistroAusente(FileNotFoundError):
    """Esa ejecución no archivó ningún registro de peticiones."""


class Filtro(NamedTuple):
    """Qué intentos enseña la tabla: los de un servidor, solo las protestas o solo los errores."""

    servidor: str | None = None
    solo_protestas: bool = False
    solo_errores: bool = False


def clave(run: str, intento: str, operacion: str) -> str:
    """La clave del índice del registro archivado.

    Returns:
        `peticiones/<run>/<intento>/<operacion>.json`.

    Raises:
        ValueError: Si la identidad no tiene la forma de una ejecución.
    """
    if not (RUN.fullmatch(run) and RUN.fullmatch(intento) and operacion in OPERACIONES):
        raise ValueError("Identidad de registro inválida")
    return f"peticiones/{run}/{intento}/{operacion}.json"


def _leer_regular(ruta: Path, restante: int) -> bytes:
    """Lee un archivo regular sin seguir enlaces y sin pasar de lo que queda del tope.

    Returns:
        Sus bytes.

    Raises:
        ValueError: Si no es un archivo regular o no cabe en lo que queda del tope.
    """
    descriptor = os.open(ruta, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(descriptor, "rb") as archivo:
        estado = os.fstat(archivo.fileno())
        if not stat.S_ISREG(estado.st_mode) or estado.st_size > restante:
            raise ValueError("Registro de peticiones no admisible")
        datos = archivo.read(restante + 1)
    if len(datos) > restante:
        raise ValueError("Registro de peticiones no admisible")
    return datos


def reunir(raiz: Path) -> bytes | None:
    """Junta, en orden, los registros de peticiones que el motor dejó junto a sus informes en el candidato.

    Returns:
        El JSONL, o None si el candidato no dejó ninguno.

    Raises:
        OSError: Si un registro no se puede leer.
        ValueError: Si la carpeta de informes sale del candidato, o un registro no es regular o pasa del tope.
    """
    carpeta = raiz / CARPETA_DE_INFORMES
    if not carpeta.is_dir():
        return None
    if carpeta.resolve() != raiz.resolve() / CARPETA_DE_INFORMES:
        raise ValueError("Carpeta de informes fuera del candidato")
    partes: list[bytes] = []
    restante = MAX_SIN_COMPRIMIR
    for ruta in sorted(ruta for ruta in carpeta.iterdir() if NOMBRE.fullmatch(ruta.name)):
        datos = _leer_regular(ruta, restante)
        restante -= len(datos)
        partes.append(datos if datos.endswith(b"\n") or not datos else datos + b"\n")
    contenido = b"".join(partes)
    return contenido or None


def _guardar(indice: str, comprimido: bytes, contenido: bytes, almacen: AlmacenTrabajos) -> None:
    """Sube el objeto por su huella y confirma su índice inmutable."""
    huella = hashlib.sha256(comprimido).hexdigest()
    with tempfile.TemporaryDirectory(prefix="faro-peticiones-") as nombre:
        archivo = Path(nombre) / "peticiones.jsonl.gz"
        archivo.write_bytes(comprimido)
        almacen.guardar("blobs/" + huella, archivo, huella, len(comprimido))
    datos = {
        "version": 1,
        "sha256": huella,
        "bytes": len(comprimido),
        "bytesSinComprimir": len(contenido),
        "lineas": contenido.count(b"\n"),
    }
    escribir_confirmado(indice, json.dumps(datos, sort_keys=True).encode(), None, almacen)


def archivar(raiz: Path, almacen: AlmacenTrabajos, ejecucion: Ejecucion) -> str:
    """Archiva el registro de peticiones del candidato y anota en el diario cómo fue; nunca lanza un error.

    Returns:
        El estado anotado, uno de `ESTADOS`.
    """
    try:
        contenido = reunir(raiz)
        comprimido = b"" if contenido is None else gzip.compress(contenido, mtime=0)
    except (OSError, ValueError):
        diario.anotar(FASE, "ilegible")
        return "ilegible"
    if contenido is None:
        diario.anotar(FASE, "ausente")
        return "ausente"
    if len(comprimido) > MAX_COMPRIMIDO:
        diario.anotar(FASE, "excede-tope")
        return "excede-tope"
    try:
        _guardar(clave(*ejecucion), comprimido, contenido, almacen)
    except (OSError, ValueError):
        # Una incidencia al archivar no cambia el resultado del ciclo ni autoriza repetir nada.
        diario.anotar(FASE, "pendiente", causa="almacen-no-confirmado")
        return "pendiente"
    diario.anotar(FASE, "guardado", bytes=len(comprimido), lineas=contenido.count(b"\n"))
    return "guardado"


def _indice(control: bytes) -> dict[str, Any]:
    """Valida el índice de un registro archivado.

    Returns:
        El índice.

    Raises:
        ValueError: Si no tiene la forma que escribe `archivar`.
    """
    indice = json.loads(control)
    enteros = ("version", "bytes", "bytesSinComprimir", "lineas")
    if not (
        isinstance(indice, dict)
        and set(indice) == {*enteros, "sha256"}
        and all(type(indice[campo]) is int for campo in enteros)
        and indice["version"] == 1
        and 0 < indice["bytes"] <= MAX_COMPRIMIDO
        and 0 < indice["bytesSinComprimir"] <= MAX_SIN_COMPRIMIR
        and isinstance(indice["sha256"], str)
        and _SHA256.fullmatch(indice["sha256"])
    ):
        raise ValueError("Índice de registro inválido")
    return indice


def leer(almacen: AlmacenTrabajos, ejecucion: Ejecucion) -> tuple[list[dict[str, Any]], int]:
    """Recupera el registro de una ejecución, coteja su huella y su tamaño y deja solo las líneas con forma de intento.

    Returns:
        Los intentos, en el orden archivado, y cuántas líneas se han descartado por su forma.

    Raises:
        RegistroAusente: Si esa ejecución no archivó ningún registro.
        ValueError: Si el índice o el contenido no cumplen el contrato.
    """
    control = almacen.leer_control(clave(*ejecucion), MAX_INDICE)
    if control is None:
        raise RegistroAusente("No hay registro de peticiones archivado para esa ejecución.")
    indice = _indice(control[0])
    with tempfile.TemporaryDirectory(prefix="faro-peticiones-") as nombre:
        ruta = Path(nombre) / "peticiones.jsonl.gz"
        almacen.recuperar("blobs/" + indice["sha256"], ruta, indice["sha256"], indice["bytes"])
        comprimido = ruta.read_bytes()
    if len(comprimido) != indice["bytes"] or hashlib.sha256(comprimido).hexdigest() != indice["sha256"]:
        raise ValueError("Registro de peticiones incompleto")
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(comprimido)) as expandido:
            contenido = expandido.read(indice["bytesSinComprimir"] + 1)
    except (OSError, EOFError) as error:
        raise ValueError("Registro de peticiones ilegible") from error
    if len(contenido) != indice["bytesSinComprimir"]:
        raise ValueError("Registro de peticiones incompleto")
    intentos, descartadas = [], 0
    for linea in contenido.decode("utf-8", errors="replace").splitlines():
        try:
            dato = json.loads(linea)
        except ValueError:
            dato = None
        if registro_de_peticiones.linea_valida(dato):
            intentos.append(dato)
        else:
            descartadas += 1
    return intentos, descartadas


def _es_protesta(intento: dict[str, Any]) -> bool:
    decision = intento.get("decision")
    return isinstance(decision, str) and decision not in _SIN_PROTESTA


def _es_error(intento: dict[str, Any]) -> bool:
    codigo = intento.get("codigo")
    con_error_http = type(codigo) is int and codigo >= PRIMER_ERROR_HTTP
    return con_error_http or intento.get("error") is not None or intento.get("enviada") is False


def _numero(valor: object, sufijo: str = "") -> str:
    return f"{valor:g}{sufijo}" if type(valor) in (int, float) and valor >= 0 else "—"


def _palabra(valor: object) -> str:
    return valor if isinstance(valor, str) and _PALABRA.fullmatch(valor) else "—"


def _fila(intento: dict[str, Any]) -> tuple[str, ...]:
    """Las celdas de un intento; lo que no tiene la forma de su columna sale como una raya.

    Returns:
        Hora, servidor, método, ruta, código o clase del error, bytes, duración, decisión y escalón.
    """
    codigo = intento.get("codigo")
    resultado = str(codigo) if type(codigo) is int and 0 < codigo <= MAX_HTTP else _palabra(intento.get("error"))
    ruta = "".join(letra if letra.isprintable() else "?" for letra in intento["ruta"])
    if intento.get("parametros"):
        ruta += "?…"
    metodo = intento.get("metodo")
    return (
        intento["instante_utc"][11:23],
        intento["servidor"],
        metodo if metodo in _METODOS else "—",
        ruta if len(ruta) <= ANCHO_DE_RUTA else ruta[: ANCHO_DE_RUTA - 1] + "…",
        resultado,
        _numero(intento.get("bytes")),
        _numero(intento.get("duracion_s"), " s"),
        _palabra(intento.get("decision")),
        f"{_numero(intento.get('escalon_antes_s'))} → {_numero(intento.get('escalon_despues_s'))}",
    )


def tabla(intentos: list[dict[str, Any]], filtro: Filtro | None = None, descartadas: int = 0) -> str:
    """La tabla legible del registro: una fila por intento, con lo que el ritmo decidió.

    Returns:
        El texto, con su cabecera, las filas que pasan el filtro y una línea final con los recuentos.
    """
    filtro = filtro or Filtro()
    elegidos = [
        intento
        for intento in intentos
        if (filtro.servidor is None or intento["servidor"] == filtro.servidor)
        and (not filtro.solo_protestas or _es_protesta(intento))
        and (not filtro.solo_errores or _es_error(intento))
    ]
    filas = [_COLUMNAS, *(_fila(intento) for intento in elegidos)]
    anchos = [max(len(fila[columna]) for fila in filas) for columna in range(len(_COLUMNAS))]
    lineas = [
        "  ".join(celda.ljust(ancho) for celda, ancho in zip(fila, anchos, strict=True)).rstrip() for fila in filas
    ]
    lineas.insert(1, "  ".join("-" * ancho for ancho in anchos))
    pie = f"{len(elegidos)} de {len(intentos)} intentos"
    if descartadas:
        pie += f"; {descartadas} líneas descartadas por su forma"
    return "\n".join([*lineas, "", pie]) + "\n"
