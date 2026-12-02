"""Evidencias adicionales que el exportador y los puntos de recuperación comparten por fuente."""

from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from plataforma_datos.orquestacion import evidencias_censos, evidencias_ediciones

VERSION_EDICIONES = 2
VERSION_CENSOS = 3


@dataclass(frozen=True)
class EvidenciasDeFuente:
    """Versión que introdujo estas evidencias y lectores de referencias lógicas y archivos físicos."""

    desde_version: int
    referencias: Callable[[Path], dict[str, str]]
    archivos: Callable[[Path], set[str]]


POR_FUENTE = {
    "fundae": EvidenciasDeFuente(VERSION_EDICIONES, evidencias_ediciones.referencias, evidencias_ediciones.archivos),
    "barcelonactiva": EvidenciasDeFuente(VERSION_CENSOS, evidencias_censos.referencias, evidencias_censos.archivos),
}
