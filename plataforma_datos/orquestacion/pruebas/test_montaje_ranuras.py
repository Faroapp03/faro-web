"""El supervisor solo acepta la pareja exacta construida por la herramienta oficial."""

import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from plataforma_datos.orquestacion.contrato_activacion import ErrorActivacion
from plataforma_datos.orquestacion.montaje_ranuras import construir_montaje
from plataforma_datos.orquestacion.planificacion_ranuras import planificar
from plataforma_datos.orquestacion.pruebas.test_planificacion_ranuras import (
    ANTERIOR,
    DEPLOYMENT,
    ESTADO,
    NUEVO,
    VERSION,
)


class MontajeRanurasTest(unittest.TestCase):
    """El proceso Node es el único doble; el cotejo del manifiesto se ejecuta de verdad."""

    def setUp(self) -> None:
        """Prepara una pareja pequeña y un plan de transición sin datos privados."""
        self.temporal = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporal.cleanup)
        self.raiz = Path(self.temporal.name).resolve()
        self.destino = self.raiz / "montaje"
        ejecucion = SimpleNamespace(checkout=self.raiz)
        self.config = SimpleNamespace(
            ejecucion=ejecucion,
            configuracion_cloudflare=self.raiz / "principal.json",
            configuracion_cloudflare_cursos=self.raiz / "cursos.json",
        )
        ancla = {"versionId": VERSION, "deploymentId": DEPLOYMENT, "ranura": "A", "artefacto": ANTERIOR}
        self.plan = planificar(ancla, ESTADO, NUEVO)
        self.artefactos = {"A": self.raiz / "A", "B": self.raiz / "B"}
        self.recurso = {"archivos": 2, "sha256Inventario": "a" * 64}
        self.pareja = {
            "version": 1,
            "ranuras": {
                nombre: identidad | {"sha256ManifiestoPaquete": identidad["huellaPaquete"] + "f" * 48}
                for nombre, identidad in (("A", ANTERIOR), ("B", NUEVO))
            },
            "recursos": {"principal/A": self.recurso, "principal/B": self.recurso, "cursos": self.recurso},
        }

    def ejecutar(self, argumentos: list[str], _cwd: Path, _plazo: int, entorno: dict) -> SimpleNamespace:
        """Simula únicamente el constructor y registra el manifiesto que luego valida Python.

        Returns:
            Salida JSON del proceso sintético.
        """
        self.assertIn("--perfil-principal", argumentos)
        self.assertNotIn("CLOUDFLARE_API_TOKEN", entorno)
        self.destino.mkdir()
        contenido = json.dumps(self.pareja, separators=(",", ":")).encode()
        (self.destino / "pareja.json").write_bytes(contenido)
        sello = hashlib.sha256(contenido).hexdigest()
        return SimpleNamespace(returncode=0, stdout=json.dumps({**self.pareja, "sha256Pareja": sello}))

    def test_comprueba_identidad_y_recursos_del_constructor(self) -> None:
        """El supervisor coteja el contenido del montaje con las dos asignaciones fijadas."""
        with patch("plataforma_datos.orquestacion.montaje_ranuras.ejecutar_con_plazo", side_effect=self.ejecutar):
            resultado = construir_montaje(self.config, self.plan, self.artefactos, self.destino, self.raiz)
        self.assertEqual(resultado["recursos"]["principal/A"], self.recurso)

    def test_rechaza_pareja_con_ranuras_cruzadas(self) -> None:
        """Un manifiesto válido con A y B intercambiadas no autoriza el ciclo."""
        self.pareja["ranuras"] = {"A": self.pareja["ranuras"]["B"], "B": self.pareja["ranuras"]["A"]}
        with (
            patch("plataforma_datos.orquestacion.montaje_ranuras.ejecutar_con_plazo", side_effect=self.ejecutar),
            self.assertRaises(ErrorActivacion),
        ):
            construir_montaje(self.config, self.plan, self.artefactos, self.destino, self.raiz)
