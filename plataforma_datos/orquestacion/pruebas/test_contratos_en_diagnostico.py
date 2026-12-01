"""El diagnóstico real da preferencia al contrato vigente sobre un punto de control anterior."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from plataforma_datos.mercado.fuentes.empresas.piezas.contrato_eticce import vinculos_actuales
from plataforma_datos.orquestacion.pruebas.test_generacion_operativa import ADMISION, preparar


class ContratosEnElDiagnostico(unittest.TestCase):
    """Un contrato externo al Python de admisión puede cambiar el resultado de Empresas."""

    def test_contrato_de_empresas_invalida_solo_su_admision(self) -> None:
        """Cambia el JSON que el verificador lee y conserva la admisión independiente de ESCO."""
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
            candidato = base / "candidato"
            preparar(candidato)
            informe = {**ADMISION, "recursos_de_validacion": vinculos_actuales()}
            (candidato / "var/actualizacion/validados/empresas/validacion.json").write_text(json.dumps(informe))
            destino = base / "diagnostico"

            def evaluar(etapa: str, esperado: int) -> dict:
                resultado = subprocess.run(
                    [
                        sys.executable,
                        "-B",
                        "-m",
                        "plataforma_datos.orquestacion.diagnostico_candidato",
                        "--candidato",
                        str(candidato),
                        "--destino",
                        str(destino),
                        "--revision",
                        "a" * 40,
                        "--dia",
                        "2026-12-01",
                        "--etapa",
                        etapa,
                    ],
                    cwd=codigo,
                    env={"PATH": os.defpath, "TMPDIR": str(base)},
                    capture_output=True,
                    timeout=45,
                )
                self.assertEqual(resultado.returncode, esperado, resultado.stderr.decode())
                return json.loads((destino / "informe.json").read_bytes())["etapas"][etapa]

            self.assertEqual(evaluar("empresas", 0)["estado"], "correcta")
            inicial = evaluar("esco", 0)
            self.assertIn(inicial["estado"], ("correcta", "reutilizada"))
            self.assertEqual(evaluar("empresas", 0)["estado"], "reutilizada")
            contrato = codigo / "plataforma_datos/mercado/fuentes/empresas/contratos/empresas-eticce2026.json"
            with contrato.open("ab") as archivo:
                archivo.write(b"\n")
            empresa = evaluar("empresas", 1)
            self.assertEqual(empresa["estado"], "fallida")
            self.assertIn("contratos", empresa["causa"])
            esco = evaluar("esco", 0)
            self.assertEqual((esco["estado"], esco["clave"]), ("reutilizada", inicial["clave"]))
