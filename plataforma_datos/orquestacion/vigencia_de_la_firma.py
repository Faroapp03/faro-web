"""Cuánto le queda al certificado de la clave diaria con que la construcción firma la web publicada.

Cuando ese certificado caduca, todos los dispositivos rechazan la web, también la copia sin conexión: es el mayor
riesgo de las firmas (`docs/firmas.md`). El supervisor del ciclo lo mira en cada ejecución, con su reloj y con la
clave que recibe en FARO_FIRMA_DIARIA, y lo cuenta con un estado de lista cerrada: preaviso con menos de 60 días, aviso
con 30 o menos y alarma con 7 o menos. No comprueba ninguna firma: eso lo hace la construcción, que además se niega a
firmar con un certificado al que le queden menos días que su margen (`herramientas/firmas/firmar-manifiesto.ts`).
Si la web de la revisión lleva la raíz de las firmas y el ciclo no ha recibido la clave, lo dice antes de empezar
(`FaltaLaClaveDiaria`): sin ella la construcción fallaría al final, después de todas las descargas. Python estándar.
"""

import base64
import binascii
import json
import math
import re
from collections.abc import Mapping
from datetime import datetime
from pathlib import Path
from typing import NamedTuple

# La variable con la clave diaria y su certificado: { formato, claves, certificado }.
VARIABLE = "FARO_FIRMA_DIARIA"
# Con menos de estos días, el preaviso: el mismo umbral con que avisa la construcción (firmar-manifiesto.ts).
DIAS_DE_PREAVISO = 60
# Con estos días o menos, el aviso (ámbar) y la alarma.
DIAS_DE_AVISO = 30
DIAS_DE_ALARMA = 7
SEGUNDOS_POR_DIA = 86_400
SIN_CLAVE, VIGENTE, PREAVISO, AVISO, ALARMA, CADUCADA, ILEGIBLE = (
    "sin-clave",
    "vigente",
    "preaviso",
    "aviso",
    "alarma",
    "caducada",
    "ilegible",
)
# Los estados posibles, y solo estos: van al diario, al resumen público del supervisor y a los avisos del ciclo.
ESTADOS = (SIN_CLAVE, VIGENTE, PREAVISO, AVISO, ALARMA, CADUCADA, ILEGIBLE)
# Dónde lleva la web su raíz de firmas, desde la raíz del código, y la forma escrita de su declaración: la que
# conserva el archivo para los generadores (herramientas/firmas/raiz-de-prueba.ts).
CLAVES_DE_LA_WEB = "web/scripts/firmas/claves-raiz.js"
_DECLARACION_DE_LA_RAIZ = re.compile(r"^export const CLAVES_RAIZ = \[([^;]*)\];$", re.MULTILINE)


class FaltaLaClaveDiaria(Exception):
    """La web de esta revisión lleva la raíz de las firmas y el ciclo no ha recibido la clave diaria."""

    def __init__(self) -> None:
        """Su texto solo nombra la variable que falta: no lleva rutas ni ningún valor."""
        super().__init__(
            f"Falta {VARIABLE}: la web de esta revisión lleva la raíz de las firmas y no se puede construir sin la "
            "clave diaria (docs/firmas.md). El ciclo se detiene antes de descargar nada."
        )


class Vigencia(NamedTuple):
    """El estado del certificado y los días enteros que le quedan; sin días si no hay clave o no se puede leer."""

    estado: str
    dias: int | None


def _caduca(texto: str) -> datetime:
    """La fecha en que caduca el certificado que acompaña a la clave diaria.

    Returns:
        La fecha `caduca` del contenido firmado del certificado, con su zona horaria.

    Raises:
        ValueError: Si la variable no tiene la forma de la clave diaria o la fecha no lleva zona horaria.
    """
    leido = json.loads(texto)
    if not isinstance(leido, dict) or not isinstance(leido.get("certificado"), dict):
        raise ValueError("sin certificado")
    contenido = json.loads(base64.b64decode(str(leido["certificado"].get("contenido")), validate=True))
    caduca = datetime.fromisoformat(str(contenido["caduca"]) if isinstance(contenido, dict) else "")
    if caduca.tzinfo is None:
        raise ValueError("fecha sin zona horaria")
    return caduca


def lleva_raiz(codigo: Path) -> bool:
    """Dice si la web de ese código lleva la raíz de las firmas: si su construcción exige la clave diaria.

    Args:
        codigo: La raíz del código que construye el ciclo.

    Returns:
        True si la lista CLAVES_RAIZ de su archivo trae alguna clave; False si está vacía, o si el archivo falta o no
        conserva la forma de su declaración: entonces lo decide la construcción.
    """
    try:
        declaracion = _DECLARACION_DE_LA_RAIZ.search((codigo / CLAVES_DE_LA_WEB).read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError):
        return False
    return declaracion is not None and bool(declaracion.group(1).strip())


def vigencia(entorno: Mapping[str, str], ahora: datetime) -> Vigencia:
    """Clasifica lo que le queda al certificado de la clave diaria del entorno.

    Args:
        entorno: El entorno del supervisor, antes de filtrarlo para sus procesos.
        ahora: El instante con que se mide, con zona horaria.

    Returns:
        El estado, de ESTADOS, y los días enteros que quedan (0 si queda menos de un día).
    """
    texto = entorno.get(VARIABLE, "").strip()
    if not texto:
        return Vigencia(SIN_CLAVE, None)
    try:
        restante = (_caduca(texto) - ahora).total_seconds()
    except (ValueError, KeyError, TypeError, binascii.Error):
        return Vigencia(ILEGIBLE, None)
    dias = math.floor(restante / SEGUNDOS_POR_DIA)
    if restante <= 0:
        return Vigencia(CADUCADA, dias)
    if dias <= DIAS_DE_ALARMA:
        return Vigencia(ALARMA, dias)
    if dias <= DIAS_DE_AVISO:
        return Vigencia(AVISO, dias)
    return Vigencia(PREAVISO if dias < DIAS_DE_PREAVISO else VIGENTE, dias)
