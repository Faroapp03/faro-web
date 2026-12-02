"""La asignación de ranuras conserva la generación servida sin inferir su etiqueta."""

import copy
import hashlib
import json
import unittest

from plataforma_datos.orquestacion.contrato_activacion import ErrorActivacion
from plataforma_datos.orquestacion.planificacion_ranuras import anclar_anterior, comprobar_pareja, planificar

VERSION = "00000000-0000-0000-0000-000000000001"
DEPLOYMENT = "00000000-0000-0000-0000-000000000002"
ANTERIOR = {"revisionCodigo": "1" * 40, "huellaPaquete": "2" * 16, "sha256Artefacto": "3" * 64}
NUEVO = {"revisionCodigo": "1" * 40, "huellaPaquete": "5" * 16, "sha256Artefacto": "6" * 64}
ESTADO = {"deploymentId": DEPLOYMENT, "versiones": [{"versionId": VERSION, "porcentaje": 100}]}


class PlanificacionRanurasTest(unittest.TestCase):
    """La planificación se basa en observaciones aportadas y no produce efectos."""

    def test_alternancia_y_artefacto_identico(self) -> None:
        """El activo siempre conserva su posición y un artefacto idéntico no requiere cambio."""
        for activa, reserva in (("A", "B"), ("B", "A")):
            with self.subTest(activa=activa):
                ancla = {"versionId": VERSION, "deploymentId": DEPLOYMENT, "ranura": activa, "artefacto": ANTERIOR}
                resultado = planificar(ancla, ESTADO, NUEVO)
                self.assertEqual(resultado["reserva"], reserva)
                self.assertEqual(resultado["artefactos"], {activa: ANTERIOR, reserva: NUEVO})
                self.assertEqual(planificar(ancla, ESTADO, ANTERIOR)["accion"], "sin-cambio")

    def test_no_planifica_si_cambia_version_o_deployment(self) -> None:
        """Una observación repartida, distinta o no identificada detiene el paso antes de mutar."""
        ancla = {"versionId": VERSION, "deploymentId": DEPLOYMENT, "ranura": "A", "artefacto": ANTERIOR}
        cambios = [
            {"deploymentId": VERSION, "versiones": ESTADO["versiones"]},
            {"deploymentId": DEPLOYMENT, "versiones": [{"versionId": DEPLOYMENT, "porcentaje": 100}]},
            {"deploymentId": DEPLOYMENT, "versiones": [{"versionId": VERSION, "porcentaje": 50}]},
        ]
        for observado in cambios:
            with self.subTest(observado=observado), self.assertRaises(ErrorActivacion):
                planificar(ancla, observado, NUEVO)
        invalida = copy.deepcopy(ancla)
        invalida["ranura"] = "C"
        with self.assertRaises(ErrorActivacion):
            planificar(invalida, ESTADO, NUEVO)

    def test_datos_distintos_con_misma_huella_publica_no_son_el_mismo_artefacto(self) -> None:
        """Una revisión o sello distinto requiere preparar la otra ranura aunque coincida el paquete."""
        ancla = {"versionId": VERSION, "deploymentId": DEPLOYMENT, "ranura": "A", "artefacto": ANTERIOR}
        candidato = NUEVO | {"huellaPaquete": ANTERIOR["huellaPaquete"]}
        self.assertEqual(planificar(ancla, ESTADO, candidato)["accion"], "preparar")
        candidato["revisionCodigo"] = "4" * 40
        self.assertEqual(planificar(ancla, ESTADO, candidato)["accion"], "requiere-puente")

    def test_ancla_cruza_dos_despliegues_y_modulo_versionado(self) -> None:
        """No se acepta selector de otro UUID, otro servicio ni contenido no canónico."""
        activacion = {
            "fase": "confirmada",
            "versionId": VERSION,
            "deploymentId": DEPLOYMENT,
            "versionIdCursos": VERSION,
            "deploymentIdCursos": DEPLOYMENT,
            "evidencia": {"artefacto": ANTERIOR},
        }
        selector = b"export const ranuraActiva = 'B';\n"
        ancla = anclar_anterior(activacion, ESTADO, ESTADO, VERSION, selector)
        self.assertEqual(ancla["ranura"], "B")
        self.assertEqual(planificar(ancla, ESTADO, NUEVO)["reserva"], "A")
        for version, contenido in ((DEPLOYMENT, selector), (VERSION, selector + b" ")):
            with self.subTest(version=version, contenido=contenido), self.assertRaises(ErrorActivacion):
                anclar_anterior(activacion, ESTADO, ESTADO, version, contenido)
        cursos = {"deploymentId": VERSION, "versiones": ESTADO["versiones"]}
        with self.assertRaises(ErrorActivacion):
            anclar_anterior(activacion, ESTADO, cursos, VERSION, selector)

    def test_pareja_fijada_por_su_hash_y_orden_de_ranuras(self) -> None:
        """Rechaza manifiestos alterados, ranuras cruzadas y revisiones que exigen puente."""
        ancla = {"versionId": VERSION, "deploymentId": DEPLOYMENT, "ranura": "A", "artefacto": ANTERIOR}
        plan = planificar(ancla, ESTADO, NUEVO)
        items = {
            nombre: identidad | {"sha256ManifiestoPaquete": identidad["huellaPaquete"] + "f" * 48}
            for nombre, identidad in (("A", ANTERIOR), ("B", NUEVO))
        }
        recurso = {"archivos": 2, "sha256Inventario": "a" * 64}
        dato = {
            "version": 1,
            "ranuras": items,
            "recursos": {"principal/A": recurso, "principal/B": recurso, "cursos": recurso},
        }
        contenido = json.dumps(dato, separators=(",", ":")).encode()
        sello = hashlib.sha256(contenido).hexdigest()
        self.assertEqual(comprobar_pareja(plan, contenido, sello)["sha256Pareja"], sello)
        with self.assertRaises(ErrorActivacion):
            comprobar_pareja(plan, contenido + b" ", sello)
        dato["ranuras"] = {"A": items["B"], "B": items["A"]}
        cruzado = json.dumps(dato).encode()
        with self.assertRaises(ErrorActivacion):
            comprobar_pareja(plan, cruzado, hashlib.sha256(cruzado).hexdigest())
