"""El control del workflow no convierte un efecto incierto en diagnóstico ni vuelve a consumir la reserva."""

import json
import sys
import tempfile
import unittest
from argparse import Namespace
from pathlib import Path
from types import ModuleType
from unittest import mock

from plataforma_datos.orquestacion import actualizar, candidato, fallo_del_candidato
from plataforma_datos.orquestacion import diagnostico_tras_rechazo as control
from plataforma_datos.orquestacion.ejecutar_mantenimiento import _habilitar_diagnostico, resumen_publico

REVISION = "a" * 40
RUN = "123"
GENERACION = {"revisionCodigo": REVISION, "sha256Manifiesto": "b" * 64}
NOMBRE = "plataforma_datos.orquestacion.diagnostico_candidato"


class PruebaDiagnosticoTrasRechazo(unittest.TestCase):
    """El marcador privado solo admite el recibo exacto y el candidato del mismo job."""

    def setUp(self) -> None:
        """Prepara el candidato y un motor de diagnóstico sin red."""
        temporal = tempfile.TemporaryDirectory()
        self.addCleanup(temporal.cleanup)
        self.trabajos = Path(temporal.name)
        self.trabajo = self.trabajos / f"run-{RUN}-1"
        self.candidato = self.trabajo / "candidato"
        self.candidato.mkdir(parents=True)
        self.recibo = json.dumps(
            {
                "resultado": "rechazado",
                "error": "actualizacion_no_admitida",
                "revisionReserva": 1,
                "estado": {"observadoEn": "2026-07-01T22:30:00Z"},
            }
        ).encode()
        (self.trabajo / control.RECIBO).write_bytes(self.recibo)
        self.motor = mock.Mock(
            return_value={
                "estado": "con-errores",
                "terminado": True,
                "etapas": [
                    {"estado": "correcta", "ruta": "/privada"},
                    {"estado": "bloqueada"},
                    {"estado": "fallida"},
                    {"estado": "reutilizada"},
                    {"estado": "detenida"},
                    {"estado": "secreto-no-publicable"},
                ],
            }
        )
        modulo = ModuleType(NOMBRE)
        modulo.diagnosticar = self.motor
        causas = mock.patch.object(control, "causas_del_paquete", return_value=None)
        modulos = mock.patch.dict(sys.modules, {NOMBRE: modulo})
        self.causas = causas.start()
        modulos.start()
        self.addCleanup(causas.stop)
        self.addCleanup(modulos.stop)

    def autorizar(self, estado: str, generacion: dict | None) -> None:
        """Simula el paso de confirmación del supervisor."""
        prueba = control.acreditacion(self.trabajo, self.recibo, generacion)
        control.guardar_marca(
            self.trabajos, {"_diagnostico": prueba, "runId": RUN, "resultado": "rechazado", "estado": estado}, REVISION
        )

    def test_sin_acuse_omite_aunque_las_entradas_sean_verificables(self) -> None:
        """Una llamada incierta conserva el diagnóstico pendiente."""
        self.autorizar("incierto", GENERACION)
        self.assertEqual(control.ejecutar(self.trabajos, REVISION, RUN)["omitidos"], 1)
        self.motor.assert_not_called()

    def test_confirmado_diagnostica_solo_una_vez_y_reutiliza_solo_totales(self) -> None:
        """Reutiliza solo los contadores cerrados del diagnóstico completo."""
        self.autorizar("aplicado", GENERACION)
        contadores = control.ejecutar(self.trabajos, REVISION, RUN)
        self.assertEqual(
            contadores,
            {
                "diagnosticos": 1,
                "omitidos": 0,
                "terminados": 1,
                "integridad": 0,
                "correctas": 1,
                "bloqueadas": 1,
                "fallidas": 1,
                "reutilizadas": 1,
                "detenidas": 1,
            },
        )
        self.assertEqual(control.ejecutar(self.trabajos, REVISION, RUN), contadores)
        self.motor.assert_called_once_with(
            self.candidato,
            self.trabajo / "diagnostico",
            REVISION,
            dia="2026-07-02",
            rechazo=control.identidad_del_informe(RUN, self.recibo, GENERACION),
        )

    def test_cota_local_no_bloquea_pero_fallo_de_integridad_si(self) -> None:
        """Una cota local no equivale a pérdida de integridad."""
        self.assertIsNone(control.acreditacion(self.trabajo, self.recibo, None))
        control.anotar_cota(self.trabajo, self.recibo)
        self.assertIsNotNone(control.acreditacion(self.trabajo, self.recibo, None))
        self.causas.return_value = {"alarmas": [{"tipo": "entrada-fijada-cambia"}]}
        self.autorizar("repetido", None)
        self.assertEqual(control.ejecutar(self.trabajos, REVISION, RUN)["omitidos"], 1)
        self.motor.assert_not_called()

    def test_oserror_sin_generacion_confirmada_omite_sin_marca_ni_motor(self) -> None:
        """El recibo exacto y el acuse permiten anunciar la omisión aunque no quede el candidato."""
        solicitud = "11111111-1111-4111-8111-111111111111"
        with mock.patch.object(actualizar, "comprobar_registro", side_effect=OSError("mensaje privado")):
            contenido = candidato.ejecutar_candidato(self.candidato, "actualizar-datos")
        contenido.update(solicitudId=solicitud, revisionReserva=110)
        self.assertEqual(contenido["error"], "candidato_no_verificable")
        self.assertEqual(fallo_del_candidato.leer(self.candidato)["clase"], "OSError")
        confirmado = {
            "version": 1,
            "solicitudId": solicitud,
            "revisionReserva": 110,
            "resultado": "rechazado",
            "runId": RUN,
            "estado": "repetido",
        }
        trabajo = self.trabajos / "sin-copia-local"
        recibo = json.dumps(contenido).encode()
        with mock.patch.object(control, "acreditacion", return_value=None) as acreditacion:
            resumen = control.acompanar(confirmado, trabajo, recibo, None)
        acreditacion.assert_not_called()
        self.assertEqual(resumen["_diagnostico"], "omitido-sin-generacion-verificable")
        salida = self.trabajos / "output"
        _habilitar_diagnostico(
            Namespace(directorio_trabajo=self.trabajos), resumen, {"GITHUB_OUTPUT": str(salida), "GITHUB_SHA": REVISION}
        )
        self.assertEqual(salida.read_text(), "diagnostico_local=omitido-sin-generacion-verificable\n")
        self.assertEqual(resumen_publico(resumen), {"version": 1, "resultado": "rechazado", "estado": "repetido"})
        self.assertFalse((self.trabajo / control.MARCA).exists())
        self.assertEqual(control.ejecutar(self.trabajos, REVISION, RUN)["diagnosticos"], 0)
        self.motor.assert_not_called()
        for respuesta, datos, generacion in (
            ({**confirmado, "estado": "incierto"}, recibo, None),
            ({**confirmado, "revisionReserva": 109}, recibo, None),
            ({**confirmado, "solicitudId": "ajena"}, recibo, None),
            (confirmado, recibo, GENERACION),
            (confirmado, json.dumps({**contenido, "error": "actualizacion_no_completada"}).encode(), None),
            (confirmado, json.dumps({**contenido, "revisionReserva": True}).encode(), None),
        ):
            with self.subTest(respuesta=respuesta, datos=datos, generacion=generacion):
                self.assertEqual(control.acompanar(respuesta, trabajo, datos, generacion), respuesta)

    def test_recibo_alterado_frena_y_un_corte_se_puede_continuar(self) -> None:
        """Solo el corte con recibo, autorización y marca intactos admite una reanudación."""
        self.autorizar("aplicado", GENERACION)
        ruta = self.trabajo / control.RECIBO
        ruta.write_bytes(self.recibo + b"\n")
        self.assertEqual(control.ejecutar(self.trabajos, REVISION, RUN)["diagnosticos"], 0)
        ruta.write_bytes(self.recibo)
        self.motor.side_effect = InterruptedError("detalle privado")
        with self.assertRaises(InterruptedError):
            control.ejecutar(self.trabajos, REVISION, RUN)
        self.motor.side_effect = None
        self.assertEqual(control.ejecutar(self.trabajos, REVISION, RUN)["terminados"], 1)
        self.assertEqual(self.motor.call_count, 2)

    def test_marca_danada_y_concurrencia_frenan_el_motor(self) -> None:
        """Un segundo proceso no entra en el mismo diagnóstico y una marca falsa lo detiene."""
        self.autorizar("aplicado", GENERACION)
        with control._exclusion(self.trabajo), self.assertRaises(BlockingIOError):
            control.ejecutar(self.trabajos, REVISION, RUN)
        (self.trabajo / control.INICIO).write_text("parcial\n")
        with self.assertRaisesRegex(ValueError, "marca local"):
            control.ejecutar(self.trabajos, REVISION, RUN)
        self.motor.assert_not_called()
