"""El intérprete real reutiliza las entradas y vuelve a comprobar una regla que cambia en disco."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from plataforma_datos.orquestacion.pruebas.test_generacion_operativa import preparar


class PruebaDiagnosticoDeCodigo(unittest.TestCase):
    """Prueba el punto de entrada en dos revisiones de la regla con los mismos datos."""

    def test_cambiar_el_validador_invalida_solo_sus_resultados(self) -> None:
        """Una regla modificada ya no admite los mismos bytes, aunque la integridad siga en verde."""
        checkout = Path(__file__).resolve().parents[3]
        with tempfile.TemporaryDirectory() as nombre:
            base = Path(nombre).resolve()
            codigo = base / "codigo"
            codigo.mkdir()
            shutil.copytree(
                checkout / "plataforma_datos",
                codigo / "plataforma_datos",
                ignore=shutil.ignore_patterns("pruebas", "__pycache__", "*.pyc"),
            )
            for ruta in ("config", "compartido"):
                (codigo / ruta).symlink_to(checkout / ruta, target_is_directory=True)
            preparar(base / "candidato")
            revision = "a" * 40
            args = [
                sys.executable,
                "-B",
                "-m",
                "plataforma_datos.orquestacion.diagnostico_candidato",
                "--candidato",
                str(base / "candidato"),
                "--destino",
                str(base / "diagnostico"),
                "--revision",
                revision,
                "--dia",
                "2026-12-01",
                "--etapa",
                "esco",
            ]

            def ejecutar(esperado: int) -> dict:
                resultado = subprocess.run(
                    args,
                    cwd=codigo,
                    env={"PATH": os.defpath, "TMPDIR": str(base)},
                    capture_output=True,
                    check=False,
                    timeout=45,
                )
                self.assertEqual(resultado.returncode, esperado, resultado.stderr.decode())
                return json.loads((base / "diagnostico/informe.json").read_bytes())["etapas"]

            primero = ejecutar(0)
            self.assertEqual(primero["esco"]["estado"], "correcta")
            self.assertEqual(ejecutar(0)["esco"]["estado"], "reutilizada")
            regla = codigo / "plataforma_datos/orquestacion/admision.py"
            antigua = 'admitida = str(validacion.get("estado", "")).startswith("Admitido")'
            nueva = antigua.replace("Admitido", "Admitido por el control nuevo")
            original = regla.read_text()
            self.assertEqual(original.count(antigua), 1)
            regla.write_text(original.replace(antigua, nueva))
            args[args.index(revision)] = "b" * 40
            cambiado = ejecutar(1)
            self.assertEqual(cambiado["esco"]["estado"], "fallida")
            self.assertIn("no admitida", cambiado["esco"]["causa"])
            self.assertNotEqual(cambiado["esco"]["clave"], primero["esco"]["clave"])
            self.assertEqual(cambiado["integridad-paquete"]["estado"], "reutilizada")
