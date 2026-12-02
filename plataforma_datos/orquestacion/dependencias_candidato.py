"""Enlaza dependencias verificadas al checkout aislado del candidato."""

import stat
from pathlib import Path

from plataforma_datos.orquestacion.configuracion_ejecutor_operativo import _exigir


def enlazar_dependencias(checkout: Path, candidato: Path) -> None:
    """Usa únicamente dependencias que ya existen como directorios en el checkout."""
    for nombre in (".venv", "node_modules"):
        dependencias = checkout / nombre
        _exigir(stat.S_ISDIR(dependencias.lstat().st_mode))
        (candidato / nombre).symlink_to(dependencias.resolve(), target_is_directory=True)
    _exigir((candidato / ".venv/bin/python").is_file())
