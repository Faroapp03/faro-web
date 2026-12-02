"""El recibo privado no se inventa ni se sobrescribe al recuperar una reserva doble."""

import copy
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from plataforma_datos.orquestacion.comprobante_ranuras import conservar_comprobante
from plataforma_datos.orquestacion.contrato_activacion import ErrorActivacion
from plataforma_datos.orquestacion.pruebas.test_activacion_ranuras import ANCLA, REFERENCIA
from plataforma_datos.orquestacion.pruebas.test_almacen_trabajos import Memoria

REF = {**REFERENCIA, "runId": "123"}
CLAVE = f"pareja-activacion/v1/{REF['solicitudId']}/1/123.json"


class ComprobanteRanurasTest(unittest.TestCase):
    """La autoridad y el almacén se simulan; el fichero y su huella son reales."""

    def setUp(self) -> None:
        """Prepara una pareja pequeña en un directorio de prueba."""
        self.temporal = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporal.cleanup)
        self.raiz = Path(self.temporal.name)
        self.datos = b'{"version":1,"ranuras":{},"recursos":{}}\n'
        (self.raiz / "pareja.json").write_bytes(self.datos)
        self.ancla = copy.deepcopy(ANCLA)
        self.ancla["sha256Pareja"] = hashlib.sha256(self.datos).hexdigest()
        self.consumidor = SimpleNamespace(referencia=lambda: REF)
        self.cliente = SimpleNamespace(leer=lambda _r: {"ancla": self.ancla})
        self.almacen = Memoria()

    def test_creacion_y_acuse_perdido_se_reanudan_sin_cambiar_bytes(self) -> None:
        """El control deriva del ancla leída y de los bytes del montaje."""
        self.almacen.corte = (CLAVE, "despues")
        conservar_comprobante(self.consumidor, self.cliente, self.almacen, self.ancla, self.raiz)
        contenido = self.almacen.objetos[CLAVE]
        self.assertEqual(json.loads(contenido)["ancla"], self.ancla)
        self.almacen.corte = None
        conservar_comprobante(self.consumidor, self.cliente, self.almacen, self.ancla, self.raiz)
        self.assertEqual(self.almacen.objetos[CLAVE], contenido)
        self.assertEqual(sum(evento == ("control", CLAVE) for evento in self.almacen.eventos), 1)

    def test_ancla_y_fichero_ajenos_no_se_guardan(self) -> None:
        """Una identidad o un manifiesto no acreditados no producen un comprobante."""
        for caso in ("ancla", "archivo"):
            with self.subTest(caso=caso):
                cliente = self.cliente if caso == "archivo" else SimpleNamespace(leer=lambda _r: {"ancla": ANCLA})
                if caso == "archivo":
                    (self.raiz / "pareja.json").write_bytes(b"{}")
                with self.assertRaises(ErrorActivacion):
                    conservar_comprobante(self.consumidor, cliente, self.almacen, self.ancla, self.raiz)
                self.assertEqual(self.almacen.objetos, {})

    def test_retorno_solo_registra_la_fachada_confirmada_y_los_dos_uuids(self) -> None:
        """El punto de vuelta pertenece a la misma pareja y no permite modificar la evidencia anterior."""
        from plataforma_datos.orquestacion.comprobante_ranuras import conservar_retorno
        from plataforma_datos.orquestacion.pruebas.test_activacion_ranuras import CURSOS, DEPLOYMENT_NUEVO, NUEVA

        progreso = {
            "fase": "principal-intermedio-confirmado",
            "versionIntermedia": NUEVA,
            "deploymentIntermedio": DEPLOYMENT_NUEVO,
        }
        self.consumidor.actual = {"versionIdCursos": CURSOS["versionId"], "deploymentIdCursos": CURSOS["deploymentId"]}
        self.cliente = SimpleNamespace(leer=lambda _r: {"ancla": self.ancla, "progreso": progreso})
        conservar_retorno(self.consumidor, self.cliente, self.almacen, self.ancla, progreso)
        clave = CLAVE.replace("pareja-activacion/", "retorno-activacion/")
        guardado = json.loads(self.almacen.objetos[clave])
        self.assertEqual(guardado["versionId"], NUEVA)
        self.assertEqual(guardado["versionIdCursos"], CURSOS["versionId"])
        self.assertEqual(guardado["sha256Pareja"], self.ancla["sha256Pareja"])
        progreso_ajeno = {**progreso, "versionIntermedia": "00000000-0000-0000-0000-000000000007"}
        with self.assertRaises(ErrorActivacion):
            conservar_retorno(self.consumidor, self.cliente, self.almacen, self.ancla, progreso_ajeno)
        self.assertEqual(sum(evento == ("control", clave) for evento in self.almacen.eventos), 1)
