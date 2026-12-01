"""Controles independientes del catálogo que pueden ejecutarse con el candidato ya cerrado."""

from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
from pathlib import Path

from plataforma_datos.orquestacion.diagnostico_por_etapas import Etapa, FalloDeEtapa

SUITE_RESERVA = "pruebas/administracion/trabajos-demanda-durable.test.ts"
PRECARGA = "./pruebas/ayudas/sin-red.ts"


def reserva_calendario(dia: str, destino: Path) -> Etapa:
    """Prepara la prueba real de reserva que falló al cambiar el mes.

    Returns:
        Etapa sin conexión ni credenciales cuya identidad incorpora el código de la batería.
    """
    checkout = Path(__file__).resolve().parents[2]
    node = shutil.which("node")
    # El ejecutor de Faro instala Node al lado del Python del ciclo.
    if node is None:
        propio = checkout / ".venv/bin/node"
        node = str(propio) if propio.is_file() else None

    def entradas() -> dict[str, str]:
        codigo = hashlib.sha256()
        for carpeta in ("src", "pruebas/administracion", "pruebas/ayudas", "pruebas/fixtures", "config", "compartido"):
            for ruta in sorted((checkout / carpeta).rglob("*")):
                if ruta.is_file() and ruta.suffix in {".ts", ".js", ".json", ".mjs"}:
                    codigo.update(ruta.relative_to(checkout).as_posix().encode() + b"\0")
                    codigo.update(hashlib.sha256(ruta.read_bytes()).digest())
        interprete = subprocess.check_output([node, "--version"], text=True).strip() if node else "no-instalado"
        return {
            "codigo": codigo.hexdigest(),
            "ejecutor": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
            "node": interprete,
            "diaDelCiclo": dia,
            "suite": SUITE_RESERVA,
            "dependencias": hashlib.sha256((checkout / "package-lock.json").read_bytes()).hexdigest(),
        }

    def comprobar() -> None:
        if node is None:
            raise OSError("Falta el ejecutable de Node")
        entorno = {
            "PATH": str(Path(node).parent) + os.pathsep + os.defpath,
            "TZ": "Europe/Madrid",
            "TMPDIR": str(destino),
            "NODE_OPTIONS": "--import=" + PRECARGA,
        }
        with (destino / "reserva-calendario.log").open("w") as log:
            resultado = subprocess.run(
                [node, "--test", SUITE_RESERVA],
                cwd=checkout,
                env=entorno,
                check=False,
                stdout=log,
                stderr=subprocess.STDOUT,
                timeout=60,
                stdin=subprocess.DEVNULL,
            )
        if resultado.returncode:
            raise FalloDeEtapa(f"prueba-de-reserva-codigo-{resultado.returncode}")

    return Etapa("prueba-reserva-calendario", (), entradas, comprobar)
