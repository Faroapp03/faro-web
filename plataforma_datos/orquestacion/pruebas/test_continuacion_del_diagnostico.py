"""Reanudación en un destino nuevo con informe, recibo y datos acreditados."""

import hashlib
import io
import json
import tempfile
import unittest
from collections import Counter
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

from plataforma_datos.orquestacion import continuacion_del_diagnostico as continuar
from plataforma_datos.orquestacion import diagnostico_candidato as motor
from plataforma_datos.orquestacion import generacion_operativa as gen
from plataforma_datos.orquestacion.diagnostico_por_etapas import Etapa, FalloDeEtapa, IntegridadDelDiagnostico
from plataforma_datos.orquestacion.identidad_diagnostico import identidad_del_informe

REVISION = "a" * 40
DIA = "2026-12-01"
SELECCION = {"datos/manifiesto.json", "entrada.txt"}


class PruebaContinuacion(unittest.TestCase):
    """Prueba el motor y sus claves a través del punto de entrada local."""

    def setUp(self) -> None:
        """Prepara dos destinos y un candidato que se mantiene intacto."""
        temporal = tempfile.TemporaryDirectory()
        self.addCleanup(temporal.cleanup)
        self.raiz = Path(temporal.name).resolve()
        self.candidato = self.raiz / "candidato"
        self.origen = self.raiz / "origen"
        self.destino = self.raiz / "segundo-runner"
        (self.candidato / "datos").mkdir(parents=True)
        (self.candidato / "datos/manifiesto.json").write_text("{}")
        (self.candidato / "entrada.txt").write_text("entrada-sintetica")
        self.recibo = self.raiz / "recibo.json"
        self.recibo.write_text(
            json.dumps({"resultado": "rechazado", "error": "actualizacion_no_admitida", "revisionReserva": 13})
        )
        _, serializado = gen.serializar_inventario(self.candidato, REVISION, SELECCION)
        self.generacion = {
            "revisionCodigo": REVISION,
            "sha256Manifiesto": hashlib.sha256(serializado.encode()).hexdigest(),
        }
        self.corte = True
        self.llamadas: Counter[str] = Counter()
        self.etapas = (
            self.preparar("primera"),
            self.preparar("fallo"),
            self.preparar("bloqueada", "fallo"),
            self.preparar("pendiente"),
        )
        for parche in (
            mock.patch.object(motor, "_etapas", return_value=self.etapas),
            mock.patch.object(gen, "_seleccion", return_value=SELECCION),
            mock.patch.object(continuar, "_comprobar_checkout"),
        ):
            parche.start()
            self.addCleanup(parche.stop)

    def preparar(self, nombre: str, *dependencias: str) -> Etapa:
        """Crea un paso correcto, determinista o interrumpido según el caso.

        Returns:
            Etapa de prueba con identidad propia.
        """

        def comprobar() -> None:
            self.llamadas[nombre] += 1
            if nombre == "fallo":
                raise FalloDeEtapa("fallo-determinista-sintetico")
            if nombre == "pendiente" and self.corte:
                raise KeyboardInterrupt

        return Etapa(nombre, dependencias, lambda: {"dato": nombre}, comprobar)

    def cortar(self, generacion: dict | None) -> continuar.InformeArchivado:
        """Interrumpe el proceso y devuelve la referencia a su última instantánea.

        Returns:
            Referencia acreditada al informe existente.
        """
        identidad = identidad_del_informe("123", self.recibo.read_bytes(), generacion)
        with self.assertRaises(KeyboardInterrupt):
            motor.diagnosticar(self.candidato, self.origen, REVISION, dia=DIA, rechazo=identidad)
        ruta = self.origen / "informe.json"
        self.assertFalse(json.loads(ruta.read_bytes())["terminado"])
        self.assertEqual(self.llamadas, Counter(primera=1, fallo=1, pendiente=1))
        return continuar.InformeArchivado(ruta, hashlib.sha256(ruta.read_bytes()).hexdigest(), self.recibo)

    def test_runner_nuevo_reutiliza_aciertos_y_fallos_y_completa_el_resto(self) -> None:
        """Solo se transfieren el informe y el recibo, y se valida cada clave recompuesta."""
        informe = self.cortar(self.generacion)
        self.assertFalse(self.destino.exists())
        self.corte = False
        recuperado = motor.diagnosticar(self.candidato, self.destino, REVISION, dia=DIA, desde=informe)
        filas = recuperado["etapas"]
        self.assertTrue(recuperado["terminado"])
        self.assertEqual(filas["primera"]["estado"], "reutilizada")
        self.assertTrue(filas["fallo"]["reutilizada"])
        self.assertEqual(filas["bloqueada"]["por"], ["fallo"])
        self.assertEqual(filas["pendiente"]["estado"], "correcta")
        self.assertEqual(self.llamadas, Counter(primera=1, fallo=1, pendiente=2))

    def test_cota_sin_generacion_deja_el_informe_pero_impide_reconstruccion(self) -> None:
        """Un informe auténtico nunca es sustituto de los bytes del candidato."""
        informe = self.cortar(None)
        with self.assertRaises(continuar.SinCopiaIntegra):
            motor.diagnosticar(self.candidato, self.destino, REVISION, dia=DIA, desde=informe)
        self.assertFalse(list(self.destino.glob("etapa-*")))

    def test_cota_sin_directorio_del_candidato_conserva_el_motivo_del_informe(self) -> None:
        """El CLI identifica por qué no se puede continuar aunque ya no quede candidato."""
        informe = self.cortar(None)
        candidato_ausente = self.raiz / "ya-no-existe"
        args = [
            "diagnostico_candidato",
            "--candidato",
            str(candidato_ausente),
            "--destino",
            str(self.destino),
            "--revision",
            REVISION,
            "--dia",
            DIA,
            "--desde-informe",
            str(informe.informe),
            "--sha256-informe",
            informe.sha256,
            "--recibo",
            str(informe.recibo),
        ]
        salida = io.StringIO()
        with mock.patch("sys.argv", args), redirect_stdout(salida):
            self.assertEqual(motor.main(), 2)
        self.assertIn("sin-copia-integra", salida.getvalue())
        self.assertFalse(self.destino.exists())

    def test_historial_alterado_frena_antes_de_crear_puntos(self) -> None:
        """Una huella, recibo, selección o dependencia que difieren bloquean la continuación."""
        informe = self.cortar(self.generacion)
        original = informe.informe.read_bytes()
        informe.informe.write_bytes(original + b"\n")
        with self.assertRaisesRegex(ValueError, "Informe distinto"):
            motor.diagnosticar(self.candidato, self.destino, REVISION, dia=DIA, desde=informe)
        informe.informe.write_bytes(original)
        recibo = self.recibo.read_bytes()
        self.recibo.write_bytes(recibo + b"\n")
        with self.assertRaisesRegex(ValueError, "Recibo distinto"):
            motor.diagnosticar(self.candidato, self.destino, REVISION, dia=DIA, desde=informe)
        self.recibo.write_bytes(recibo)
        entrada = self.candidato / "entrada.txt"
        entrada.write_text("otra")
        with self.assertRaisesRegex(ValueError, "Generación local distinta"):
            motor.diagnosticar(self.candidato, self.destino, REVISION, dia=DIA, desde=informe)
        entrada.write_text("entrada-sintetica")
        alterado = json.loads(original)
        alterado["etapas"]["fallo"]["depende"] = ["primera"]
        contenido = json.dumps(alterado).encode()
        informe.informe.write_bytes(contenido)
        prueba = continuar.InformeArchivado(informe.informe, hashlib.sha256(contenido).hexdigest(), self.recibo)
        with self.assertRaises(IntegridadDelDiagnostico):
            motor.diagnosticar(self.candidato, self.destino, REVISION, dia=DIA, desde=prueba)
        self.assertFalse(list(self.destino.glob("etapa-*")))
