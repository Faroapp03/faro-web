"""Un candidato igual al que sirven ambos roles cierra el trabajo sin nueva publicación."""

import hashlib
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from plataforma_datos.orquestacion import ciclo_dos_ranuras as ciclo
from plataforma_datos.orquestacion.contrato_activacion import ErrorActivacion
from plataforma_datos.orquestacion.pruebas.test_ciclo_dos_ranuras import ANCLA, DEPLOYMENT, VERSION


class SinCambioTest(unittest.TestCase):
    """La identidad completa y los dos roles son requisitos de la no-operación."""

    def setUp(self) -> None:
        """Prepara el mismo artefacto con un recibo y una reserva nuevos."""
        self.art = ANCLA["artefacto"]
        self.ref = {"solicitudId": "11111111-1111-4111-8111-111111111111", "revisionReserva": 23, "runId": "100"}
        self.previa = {
            "fase": "confirmada",
            "versionId": VERSION,
            "deploymentId": DEPLOYMENT,
            "versionIdCursos": VERSION,
            "deploymentIdCursos": DEPLOYMENT,
            "evidencia": {"artefacto": self.art, "generacion": ANCLA["generacionAnterior"]},
            "trabajo": ANCLA["actaAnterior"],
        }
        self.pair = {"deploymentId": DEPLOYMENT, "versiones": [{"versionId": VERSION, "porcentaje": 100}]}
        from plataforma_datos.orquestacion.pruebas.test_almacen_trabajos import Memoria

        self.almacen = Memoria()
        self.indice = {
            "artefacto": self.art,
            "generacion": ANCLA["generacionAnterior"],
            "recibo": {"sha256": hashlib.sha256(b"recibo").hexdigest()},
        }
        config = SimpleNamespace(
            ejecucion=SimpleNamespace(
                variante_cloudflare="oficial",
                recuperacion_activacion=False,
                run_id="100",
                solicitud_id=self.ref["solicitudId"],
                revision_reserva=23,
            )
        )
        self.con = SimpleNamespace(
            estado={"revision": 10, "ultimaActivacion": self.previa},
            cliente=Mock(),
            trabajo_conservado=(self.indice, b"recibo"),
            configuracion=config,
            referencia=lambda: self.ref,
        )
        self.base = Mock()
        self.base.operar.return_value = self.pair

    def test_sin_efectos_repite_un_solo_acuse_desde_la_autoridad(self) -> None:
        """La autoridad reconoce la repetición sin modificar datos ni proveedores."""
        with (
            patch.object(ciclo, "leer_selector_version", return_value=b"export const ranuraActiva = 'A';\n"),
            patch.object(ciclo, "ClienteRanuras") as cliente,
            patch.object(ciclo, "_montar") as montar,
            patch.object(ciclo, "descriptor_de_la_variante", return_value={}),
            patch.object(ciclo, "fijar_modo") as fijar,
        ):
            self.con.cliente.observar_construccion.return_value = VERSION
            cliente.return_value.confirmar_sin_cambio.side_effect = ["aplicado", "repetido"]
            for _ in range(2):
                resultado = ciclo._preparar_reserva(self.con, self.base, self.almacen, Path("/tmp"), self.art)
                self.assertEqual(resultado["fase"], "omitida")
                self.assertEqual(resultado["resultado"], "sin-cambio")
            self.assertEqual([ll.args[0] for ll in self.base.operar.call_args_list], ["estado"] * 8)
            self.assertEqual(cliente.return_value.confirmar_sin_cambio.call_count, 2)
            montar.assert_not_called()
            self.assertEqual(fijar.call_count, 2)
            clave = f"sin-cambio-activacion/v1/{self.ref['solicitudId']}/23/100.json"
            self.assertIsNotNone(self.almacen.leer_control(clave, 8192))
            self.assertEqual(
                cliente.return_value.confirmar_sin_cambio.call_args_list[0],
                cliente.return_value.confirmar_sin_cambio.call_args_list[1],
            )

    def test_recupera_mismo_trabajo_sin_repetir_si_se_corta_al_conservar_el_acuse(self) -> None:
        """El servidor que ya lo cerró contesta repetido; R2 recupera un único comprobante de la misma reserva."""
        from plataforma_datos.orquestacion.sin_cambio_ranuras import acuse_conservado

        with (
            patch.object(ciclo, "leer_selector_version", return_value=b"export const ranuraActiva = 'A';\n"),
            patch.object(ciclo, "ClienteRanuras") as cliente,
            patch.object(ciclo, "fijar_modo"),
        ):
            self.con.cliente.observar_construccion.return_value = VERSION
            cliente.return_value.confirmar_sin_cambio.side_effect = ["aplicado", "repetido"]
            with (
                patch("plataforma_datos.orquestacion.sin_cambio_ranuras.escribir_confirmado", side_effect=OSError),
                self.assertRaises(OSError),
            ):
                ciclo._preparar_reserva(self.con, self.base, self.almacen, Path("/tmp"), self.art)
            self.assertFalse(acuse_conservado(self.almacen, self.ref, self.indice))
            self.con.configuracion.ejecucion.recuperacion_activacion = True
            resumen = ciclo._preparar_reserva(self.con, self.base, self.almacen, Path("/tmp"), self.art)
            self.assertEqual(resumen["resultado"], "sin-cambio")
            self.assertTrue(acuse_conservado(self.almacen, self.ref, self.indice))
            clave = f"sin-cambio-activacion/v1/{self.ref['solicitudId']}/23/100.json"
            import json

            d = json.loads(self.almacen.objetos[clave])
            del d["comprobacion"]["cursos"]
            self.almacen.objetos[clave] = json.dumps(d).encode()
            with self.assertRaises(ErrorActivacion):
                acuse_conservado(self.almacen, self.ref, self.indice)

    def test_lectura_incompleta_o_cambio_durante_la_sonda_no_cierra(self) -> None:
        """Un rol que cambia durante la lectura impide resolver la marca."""
        for problema in ("cursos", "origen", "parcial"):
            con = self.con
            base = Mock()
            base.operar.side_effect = [
                self.pair,
                self.pair,
                self.pair,
                dict(self.pair, deploymentId=self.ref["solicitudId"]) if problema == "cursos" else self.pair,
            ]
            con.cliente.observar_construccion.return_value = (
                self.ref["solicitudId"] if problema == "origen" else VERSION
            )
            con.estado["ultimaActivacion"] = {
                **self.previa,
                "fase": "reservada" if problema == "parcial" else "confirmada",
            }
            with (
                self.subTest(problema=problema),
                patch.object(ciclo, "leer_selector_version", return_value=b"export const ranuraActiva = 'A';\n"),
                patch.object(ciclo, "ClienteRanuras") as cliente,
                patch.object(ciclo, "fijar_modo"),
                self.assertRaises(ErrorActivacion),
            ):
                ciclo._preparar_reserva(con, base, self.almacen, Path("/tmp"), self.art)
            cliente.return_value.confirmar_sin_cambio.assert_not_called()
