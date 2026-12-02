"""Preparación histórica: fechas reales de origen, vigencia de hoy y ninguna publicación."""

import copy
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from plataforma_datos.orquestacion import preparar_reversion as vuelta
from plataforma_datos.orquestacion.contrato_activacion import ErrorActivacion
from plataforma_datos.orquestacion.pruebas.test_activacion_ranuras import ANCLA, REFERENCIA

REF = {**REFERENCIA, "runId": "124"}
VIGENTE = {"revisionCodigo": "1" * 40, "sha256Manifiesto": "c" * 64}
RECIBO = b'{"resultado":"validado","huellaPaquete":"2222222222222222","terminadoEn":"2026-11-30T12:00:00Z"}'


def fixture() -> tuple[dict, dict, dict, dict]:
    """Produce controles artificiales con identidad histórica consistente.

    Returns:
        Comprobante, referencia, activación e índice de la generación anterior.
    """
    ancla = copy.deepcopy(ANCLA)
    ancla["actaAnterior"]["huellaRecibo"] = hashlib.sha256(RECIBO).hexdigest()
    pareja = {"version": 1, "ranuras": {}, "recursos": {}}
    serial = (json.dumps(pareja, sort_keys=True, separators=(",", ":")) + "\n").encode()
    ancla["sha256Pareja"] = hashlib.sha256(serial).hexdigest()
    comprobante = {"version": 1, **REF, "ancla": ancla, "pareja": pareja}
    referencia = {"trabajo": REF, "bloqueoOperativo": False, "baseOperativa": VIGENTE, "ultimaValidada": VIGENTE}
    actual = {
        "fase": "confirmada",
        "trabajo": REF,
        "evidencia": {"artefacto": ancla["candidato"], "generacion": VIGENTE},
        "versionId": "00000000-0000-0000-0000-000000000003",
        "versionIdCursos": "00000000-0000-0000-0000-000000000004",
    }
    indice = {"generacion": ancla["generacionAnterior"], "artefacto": ancla["artefacto"]}
    return comprobante, referencia, actual, indice


class PrepararReversionTest(unittest.TestCase):
    """Las fronteras se simulan; el cálculo de huellas y las decisiones son reales."""

    def test_origen_exige_acta_anterior_y_que_autoridad_y_referencia_coincidan(self) -> None:
        """Rechaza un acta ajena o una referencia que ya cambió."""
        comprobante, referencia, actual, indice = fixture()
        cliente = SimpleNamespace(activacion=lambda _o: {})
        with (
            patch.object(vuelta, "leer_referencia", return_value=referencia),
            patch.object(vuelta, "leer_estado", return_value={"ultimaActivacion": actual}),
            patch.object(vuelta, "recuperar_trabajo", return_value=(indice, RECIBO)),
        ):
            ancla, *_ = vuelta._origen(comprobante, cliente, object())
            self.assertEqual(ancla["generacionAnterior"], ANCLA["generacionAnterior"])
            ajena = copy.deepcopy(comprobante)
            ajena["ancla"]["actaAnterior"]["huellaRecibo"] = "f" * 64
            with self.assertRaises(ErrorActivacion):
                vuelta._origen(ajena, cliente, object())
            cambiada = copy.deepcopy(referencia)
            cambiada["baseOperativa"] = ANCLA["generacionAnterior"]
            with patch.object(vuelta, "leer_referencia", return_value=cambiada), self.assertRaises(ErrorActivacion):
                vuelta._origen(comprobante, cliente, object())

    def test_solo_una_fuente_vencida_exige_refresco(self) -> None:
        """El planificador real conserva revisiones manuales cuando no hay descargas vencidas."""
        from datetime import UTC, datetime, timedelta

        from plataforma_datos.orquestacion.planificacion_de_comprobaciones import CONJUNTOS, planificar

        ahora = datetime(2026, 12, 1, 6, tzinfo=UTC)
        intentos = {c.id: ahora for c in CONJUNTOS if c.operacion == "descargar"}
        reciente = planificar(ahora, intentos)
        vencido = planificar(ahora + timedelta(days=366), intentos)
        self.assertTrue(reciente.revisiones)
        self.assertFalse(reciente.fuentes)
        self.assertTrue(vencido.fuentes)
        with patch.object(vuelta, "plan_desde_registro", return_value=reciente):
            self.assertFalse(vuelta._hay_revision(Path()))
        with patch.object(vuelta, "plan_desde_registro", return_value=vencido):
            self.assertTrue(vuelta._hay_revision(Path()))

    def test_caducidad_o_frontera_de_fecha_no_autorizan_publicar(self) -> None:
        """Una caducidad antes o después del motor lleva al ciclo ordinario."""
        comprobante, referencia, actual, _ = fixture()
        # Una generación sellada puede proceder de una revisión anterior al código autorizado de hoy.
        comprobante["ancla"]["generacionAnterior"]["revisionCodigo"] = "2" * 40
        antiguo = json.loads(RECIBO)
        for revisiones in ((True,), (False, True), (False, False)):
            with self.subTest(revisiones=revisiones), tempfile.TemporaryDirectory() as nombre:
                raiz = Path(nombre)
                config = SimpleNamespace(
                    ejecucion=SimpleNamespace(
                        checkout=raiz,
                        revision_codigo="1" * 40,
                        accion="comprobar-programada",
                        revisar_paquete_pendiente=True,
                        en_paralelo=False,
                        reanudar_entradas=False,
                    )
                )

                def recuperar(destino: Path, *_argumentos: object) -> None:
                    (destino / "contenido").mkdir(parents=True)

                def aprovisionar(_checkout: Path, destino: Path, *_argumentos: object) -> None:
                    destino.mkdir()

                salida = {"resultado": "validado", "terminadoEn": "2026-12-01T12:00:00Z"}
                with (
                    patch.object(vuelta, "_origen", return_value=(comprobante["ancla"], referencia, actual, antiguo)),
                    patch.object(vuelta, "AdaptadorVersiones", return_value=object()),
                    patch.object(vuelta, "_comprobar_servicio") as servicio,
                    patch.object(vuelta, "recuperar_generacion", side_effect=recuperar) as recuperar_gen,
                    patch.object(vuelta, "aprovisionar_candidato", side_effect=aprovisionar),
                    patch.object(vuelta, "_hay_revision", side_effect=revisiones),
                    patch.object(vuelta, "_entorno", return_value={}),
                    patch.object(vuelta, "_candidato", return_value=json.dumps(salida).encode()) as motor,
                    patch.object(vuelta, "leer_referencia", return_value=referencia),
                ):
                    resultado = vuelta.preparar_reversion(config, object(), object(), comprobante, raiz)
                self.assertEqual(resultado["terminadoEnAnterior"], "2026-11-30T12:00:00Z")
                self.assertEqual(recuperar_gen.call_count, 2)
                self.assertEqual(servicio.call_count, 2)
                self.assertEqual(resultado["estado"], "actualizar" if any(revisiones) else "validada")
                if revisiones[0]:
                    motor.assert_not_called()
                else:
                    self.assertTrue(motor.call_args.kwargs["historica"])

    def test_la_referencia_concurrente_detiene_incluso_cuando_la_validacion_pasa(self) -> None:
        """Un avance concurrente impide adoptar el resultado local."""
        comprobante, referencia, actual, _ = fixture()
        with tempfile.TemporaryDirectory() as nombre:
            raiz = Path(nombre)
            config = SimpleNamespace(
                ejecucion=SimpleNamespace(
                    checkout=raiz,
                    revision_codigo="1" * 40,
                    accion="comprobar-programada",
                    revisar_paquete_pendiente=True,
                    en_paralelo=False,
                    reanudar_entradas=False,
                )
            )

            def recuperar(destino: Path, *_argumentos: object) -> None:
                (destino / "contenido").mkdir(parents=True)

            def aprovisionar(_checkout: Path, destino: Path, *_argumentos: object) -> None:
                destino.mkdir()

            cambiada = {**referencia, "trabajo": {**REF, "runId": "125"}}
            with (
                patch.object(
                    vuelta, "_origen", return_value=(comprobante["ancla"], referencia, actual, json.loads(RECIBO))
                ),
                patch.object(vuelta, "AdaptadorVersiones", return_value=object()),
                patch.object(vuelta, "_comprobar_servicio"),
                patch.object(vuelta, "recuperar_generacion", side_effect=recuperar),
                patch.object(vuelta, "aprovisionar_candidato", side_effect=aprovisionar),
                patch.object(vuelta, "_hay_revision", return_value=False),
                patch.object(vuelta, "_entorno", return_value={}),
                patch.object(vuelta, "_candidato", return_value=b'{"resultado":"validado"}'),
                patch.object(vuelta, "leer_referencia", return_value=cambiada),
                self.assertRaises(ErrorActivacion),
            ):
                vuelta.preparar_reversion(config, object(), object(), comprobante, raiz)

    def test_motor_historico_prohibe_descargar_y_no_hereda_reloj_de_ensayo(self) -> None:
        """La preparación usa todas las fuentes sin descarga y limpia ambos relojes especiales."""
        import os

        from plataforma_datos.orquestacion import candidato, ejecutor_operativo
        from plataforma_datos.orquestacion.piezas_de_la_actualizacion import FUENTES

        with tempfile.TemporaryDirectory() as nombre:
            raiz = Path(nombre)
            con_reloj = {"FARO_INSTANTE": "2020-01-01T00:00:00Z", "FARO_HOY": "2020-01-01"}
            with patch.dict(os.environ, con_reloj):
                entorno = ejecutor_operativo._entorno(raiz)
            self.assertNotIn("FARO_INSTANTE", entorno)
            self.assertNotIn("FARO_HOY", entorno)
            with patch.object(candidato, "ejecutar_candidato", return_value={"resultado": "validado"}) as motor:
                candidato._crear_recibo(raiz / "recibo.json", raiz, "comprobar-programada", True, historica=True)
            self.assertEqual(set(motor.call_args.kwargs["sin_descargar"]), set(FUENTES))
            self.assertTrue(motor.call_args.kwargs["revisar_paquete_pendiente"])
