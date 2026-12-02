"""El resultado omitido por el runner se recupera mediante el lector integral del almacén."""

import json
import unittest
from contextlib import nullcontext
from unittest.mock import patch

from plataforma_datos.orquestacion import almacen_trabajos as trabajos
from plataforma_datos.orquestacion import resultado_del_candidato as recuperacion
from plataforma_datos.orquestacion.pruebas.test_almacen_trabajos import CODIGO, SOLICITUD, Memoria, recibo, serializar


class PruebaResultadoDelCandidato(unittest.TestCase):
    """Crea solo reservas, recibos y bytes sintéticos en un almacén en memoria."""

    def setUp(self) -> None:
        """Aísla el transporte del proveedor y conserva el lector de producción."""
        self.almacen = Memoria()
        self.base = self.almacen.generacion("base")
        self.ref = trabajos.inicializar_referencia(self.base, self.almacen)
        self.entorno = {
            "FARO_SOLICITUD_ID": SOLICITUD,
            "FARO_REVISION_RESERVA": "1",
            "GITHUB_RUN_ID": "50",
            "GITHUB_SHA": CODIGO,
            "FARO_ACCION": "actualizar-datos",
        }
        self.enterContext(patch.object(recuperacion, "configuracion_privada", return_value=object()))
        self.enterContext(patch.object(recuperacion, "AlmacenS3", return_value=nullcontext(self.almacen)))

    def test_validado_y_rechaza_tupla_revision_accion_o_recibo_manipulados(self) -> None:
        """Solo una coincidencia integral puede habilitar la operación."""
        indice = trabajos.conservar_trabajo(
            recibo(),
            "50",
            CODIGO,
            self.ref,
            self.almacen.generacion("nueva"),
            artefacto=self.almacen.artefacto(),
            almacen=self.almacen,
        )
        self.assertEqual(recuperacion.resultado_del_run(self.entorno), "validado")
        for clave, distinto in (
            ("GITHUB_RUN_ID", "51"),
            ("GITHUB_SHA", "e" * 40),
            ("FARO_ACCION", "actualizar-cursos"),
            ("FARO_REVISION_RESERVA", "2"),
        ):
            with self.subTest(clave=clave), self.assertRaises(ValueError):
                recuperacion.resultado_del_run(self.entorno | {clave: distinto})
        self.almacen.objetos["blobs/" + indice["recibo"]["sha256"]] = b"ajeno"
        with self.assertRaises(ValueError):
            recuperacion.resultado_del_run(self.entorno)

    def test_rechazo(self) -> None:
        """El recibo exacto conserva su veredicto negativo."""
        trabajos.conservar_trabajo(recibo(resultado="rechazado"), "50", CODIGO, self.ref, None, almacen=self.almacen)
        self.assertEqual(recuperacion.resultado_del_run(self.entorno), "rechazado")

    def test_sin_pendientes(self) -> None:
        """Se preserva la reanudación nativa cuando la última reserva carece de nuevas fuentes."""
        datos = json.loads(recibo())
        datos.update(accion="reintentar-pendientes", resultado="sin-pendientes", veredicto=None, huellaPaquete=None)
        trabajos.conservar_trabajo(serializar(datos), "50", CODIGO, self.ref, self.base, almacen=self.almacen)
        self.assertEqual(
            recuperacion.resultado_del_run(self.entorno | {"FARO_ACCION": "reintentar-pendientes"}), "sin-pendientes"
        )
