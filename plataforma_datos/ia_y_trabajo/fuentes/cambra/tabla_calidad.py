"""Materializa temporalmente la tabla fijada para la verificación completa del SHA de main."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import zlib
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from tempfile import NamedTemporaryFile

from plataforma_datos.comun.nucleo import RAIZ, ErrorFuente
from plataforma_datos.ia_y_trabajo.fuentes.cambra.tabla_privada import MAX_BYTES, RUTA, huella_fijada

PREFIJO = "FARO_TABLA_CAMBRA_"
VARIABLE = "FARO_TABLA_CALIDAD_GZIP_B64"
MAX_SECRETO = 48_000
PYTHON = re.compile(
    r"Ran \d+ tests? in [\d.]+s(?: \(Python, dos procesos\); omitidos=\d+, fallos=\d+, errores=\d+, "
    r"fallos esperados=\d+, éxitos inesperados=\d+)?"
)
RESUMEN = re.compile(r"(?:OK(?: \(skipped=\d+\))?|FAILED \([a-z0-9=, ]+\)|Código de salida de la verificación: \d+)")


def nombre(raiz: Path) -> str:
    """Nombre de la única versión del secreto que puede leer esta revisión.

    Returns:
        Nombre derivado de la huella registrada en el manifiesto.
    """
    return PREFIJO + huella_fijada(raiz).upper()


def contenido(valor: str, esperada: str) -> bytes:
    """Abre un solo gzip acotado y coteja los bytes antes de crear un archivo.

    Returns:
        Contenido íntegro de la versión esperada.

    Raises:
        ValueError: Si el tamaño, el formato o la huella son incorrectos.
    """
    if not valor or len(valor) > MAX_SECRETO:
        raise ValueError("Se necesita el secreto fijado y dentro del tamaño admitido")
    stream = zlib.decompressobj(16 + zlib.MAX_WBITS)
    dato = stream.decompress(base64.b64decode(valor, validate=True), MAX_BYTES + 1)
    if len(dato) > MAX_BYTES or not stream.eof or stream.unused_data or stream.unconsumed_tail:
        raise ValueError("Contenedor incompleto, múltiple o demasiado grande")
    if hashlib.sha256(dato).hexdigest() != esperada:
        raise ValueError("La tabla no coincide con el manifiesto")
    return dato


@contextmanager
def copia_temporal(raiz: Path, dato: bytes) -> Iterator[None]:
    """La prueba ve un archivo completo y privado; una ruta preexistente queda a salvo.

    Raises:
        ValueError: Si la ruta ya no apunta al mismo archivo al terminar.
    """
    destino = raiz / RUTA
    with NamedTemporaryFile(dir=destino.parent, prefix=".cambra-") as temporal:
        temporal.write(dato)
        temporal.flush()
        identidad = os.fstat(temporal.fileno())
        os.link(temporal.name, destino)
    # La construcción empieza con una sola ruta privada, la que el exportador excluye.
    try:
        yield
    finally:
        if not os.path.samestat(identidad, destino.stat(follow_symlinks=False)):
            raise ValueError("La ruta privada cambió durante la prueba")
        destino.unlink()


def linea_publica(linea: str, raiz: Path) -> str | None:
    """Publica contadores, ubicaciones de pruebas existentes y estados; descarta valores y diferencias.

    Returns:
        Resumen admitido o None para cualquier otra salida.
    """
    if PYTHON.fullmatch(linea) or RESUMEN.fullmatch(linea):
        return linea
    if linea.startswith('{"type":"test:'):
        try:
            evento = json.loads(linea)
        except ValueError:
            return None
        return _evento_node(evento, raiz)
    return None


def _evento_node(evento: dict, raiz: Path) -> str | None:
    tipo, datos = evento.get("type"), evento.get("data")
    if not isinstance(datos, dict) or tipo not in ("test:fail", "test:summary"):
        return None
    ruta = None
    if "file" in datos:
        try:
            ruta = Path(datos["file"]).relative_to(raiz)
        except (ValueError, TypeError):
            return None
        if ".." in ruta.parts or "pruebas" not in ruta.parts or not (raiz / ruta).is_file():
            return None
    if tipo == "test:fail":
        return f"Fallo Node: {ruta.as_posix()}" if ruta else None
    cuentas = datos.get("counts")
    claves = ("tests", "failed", "passed", "cancelled", "skipped", "todo", "topLevel", "suites")
    if not isinstance(cuentas, dict) or not all(type(cuentas.get(c)) is int and cuentas[c] >= 0 for c in claves):
        return None
    publico = {"counts": {c: cuentas[c] for c in claves}}
    if ruta is not None:
        publico["file"] = str(raiz / ruta)
    return json.dumps({"type": tipo, "data": publico}, separators=(",", ":"))


def verificar(raiz: Path, valor: str) -> int:
    """Ejecuta la batería normal con el original y reenvía solo diagnósticos seguros al registro público.

    Returns:
        Código de salida de la comprobación completa.
    """
    dato = contenido(valor, huella_fijada(raiz))
    with (
        copia_temporal(raiz, dato),
        subprocess.Popen(
            ["npm", "run", "verificar"],
            cwd=raiz,
            text=True,
            errors="replace",
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            env={k: v for k, v in os.environ.items() if k != VARIABLE},
        ) as proceso,
    ):
        assert proceso.stdout is not None
        for linea in proceso.stdout:
            salida = linea_publica(linea.rstrip("\r\n"), raiz)
            if salida:
                print(salida, flush=True)
        return proceso.wait()


def main() -> int:
    """El valor secreto circula solo por entorno y los rechazos tienen un mensaje sin datos.

    Returns:
        Código de la batería, cero al identificar la tabla o dos por una orden incorrecta.
    """
    if sys.argv[1:] == ["nombre"]:
        print("tabla=" + nombre(RAIZ))
        return 0
    if sys.argv[1:] == ["--", "npm", "run", "verificar"]:
        return verificar(RAIZ, os.environ.pop(VARIABLE, ""))
    return 2


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, zlib.error, ErrorFuente):
        sys.exit("No se pudo verificar la tabla privada y ejecutar Calidad sobre esta revisión.")
