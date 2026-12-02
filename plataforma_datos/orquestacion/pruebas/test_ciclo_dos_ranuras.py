"""Conexión de la entrada de activación con las fases de dos ranuras, con fronteras simuladas."""

import copy
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from plataforma_datos.orquestacion.activacion import activar_trabajo
from plataforma_datos.orquestacion.contrato_activacion import exigir
from plataforma_datos.orquestacion.pruebas.test_activacion_ranuras import (
    ANCLA,
    CANDIDATO,
    CURSOS,
    DEPLOYMENT,
    DEPLOYMENT_NUEVO,
    NUEVA,
    REFERENCIA,
    VERSION,
    Autoridad,
)

FINAL = "00000000-0000-0000-0000-000000000005"
REF = {**REFERENCIA, "runId": "123"}
EVIDENCIA = {"artefacto": CANDIDATO, "sha256Indice": "7" * 64, "sha256ManifiestoWeb": "8" * 64, "generacion": {}}


class ConsumidorSimulado:
    """Reproduce el registro nativo compartido entre reanudaciones del mismo intento."""

    def __init__(self) -> None:
        self.estado = {"revision": 0, "ultimaActivacion": None}
        self.trabajo_conservado = None

    @property
    def actual(self) -> dict:
        """Devuelve la activación del trabajo en curso.

        Returns:
            Documento mutable que representa la autoridad simulada.
        """
        return self.estado["ultimaActivacion"]

    def referencia(self) -> dict:
        """Identifica el trabajo de ensayo.

        Returns:
            Referencia sintética completa.
        """
        return REF

    def transicion(self, _operacion: str, paso: dict | None = None) -> str:
        """Aplica una fase y sus identidades.

        Returns:
            Acuse sintético aplicado.
        """
        if _operacion == "recuperar":
            self.actual["recuperacion"] = {"intento": "2"}
            return "aplicado"
        assert paso is not None
        self.actual["fase"] = paso["tipo"]
        self.actual.update({k: v for k, v in paso.items() if k != "tipo"})
        return "aplicado"


class ProveedorSimulado:
    """Cuenta cada efecto y permite perder su respuesta una vez después de aplicarlo."""

    def __init__(self) -> None:
        self.base = self
        self.activo = VERSION
        self.intermedios: list[str] = []
        self.finales: list[str] = []
        self.efectos: list[str] = []
        self.corte = None

    def efecto(self, nombre: str) -> None:
        """Aplica un efecto observable y eventualmente pierde su acuse.

        Raises:
            OSError: El efecto se aplicó pero su respuesta no llegó.
        """
        self.efectos.append(nombre)
        if self.corte == nombre:
            self.corte = None
            raise OSError("acuse perdido")

    def comprobar_anterior(self, ancla: dict, cursos: dict) -> None:
        """Solo se admite el principal anterior y la pareja de Cursos esperada."""
        exigir(ancla == ANCLA and self.activo == VERSION and cursos in (ANCLA["cursos"], CURSOS))

    def subir_intermedio(self) -> str:
        """Conserva una única versión intermedia.

        Returns:
            UUID subido.
        """
        self.intermedios.append(NUEVA)
        self.efecto("subir-intermedio")
        return NUEVA

    def buscar_intermedio(self) -> list[str]:
        """Lee las versiones guardadas.

        Returns:
            UUID coincidentes.
        """
        return list(self.intermedios)

    def promover_intermedio(self, version: str, deployment: str) -> None:
        """Promueve solo si coincide la identidad anterior."""
        exigir((version, deployment) in ((NUEVA, DEPLOYMENT), (FINAL, DEPLOYMENT_NUEVO)))
        self.activo = version
        self.efecto("promover-intermedio" if version == NUEVA else "promover-final")

    def observar_intermedio(self, version: str, cursos: dict) -> str:
        """Acredita la fachada intermedia y Cursos.

        Returns:
            UUID de despliegue intermedio.
        """
        exigir(self.activo == version == NUEVA and cursos == CURSOS)
        return DEPLOYMENT_NUEVO

    def subir_final(self) -> str:
        """Conserva una única versión final.

        Returns:
            UUID subido.
        """
        self.finales.append(FINAL)
        self.efecto("subir-final")
        return FINAL

    def buscar_final(self) -> list[str]:
        """Lee las versiones finales.

        Returns:
            UUID coincidentes.
        """
        return list(self.finales)


class CicloDosRanurasTest(unittest.TestCase):
    """Prueba el supervisor real con autoridad y proveedor simulados persistentes."""

    def test_entrada_real_reanuda_los_cuatro_efectos_sin_repetirlos(self) -> None:
        """Cada acuse perdido deja fase durable y se concilia antes del siguiente efecto."""
        for corte in (None, "subir-intermedio", "promover-intermedio", "subir-final", "promover-final"):
            with self.subTest(corte=corte), tempfile.TemporaryDirectory() as nombre:
                consumidor, proveedor, autoridad = ConsumidorSimulado(), ProveedorSimulado(), Autoridad()
                proveedor.corte = corte
                ejecucion = SimpleNamespace(
                    solicitud_id=REF["solicitudId"],
                    revision_reserva=1,
                    run_id="123",
                    revision_codigo="1" * 40,
                    accion="actualizar-datos",
                    recuperacion_activacion=False,
                    directorio_trabajo=Path(nombre),
                )
                configuracion = SimpleNamespace(ejecucion=ejecucion)
                consumidor.configuracion = configuracion
                consumidor.cliente = object()
                indice = {"revisionCodigo": "1" * 40, "accion": "actualizar-datos", "artefacto": CANDIDATO}
                pareja = {"recursos": {}}

                def reservar(*_args: object) -> tuple:
                    consumidor.estado["ultimaActivacion"] = {  # noqa: B023 - La función se ejecuta en esta iteración.
                        "trabajo": REF,
                        "fase": "reservada",
                        "versionId": None,
                        "deploymentId": None,
                    }
                    return ANCLA, pareja, {"B": Path(nombre)}, "9" * 64  # noqa: B023

                def preparar(_consumidor: object, _base: object, evidencia: dict) -> None:
                    consumidor.actual["evidencia"] = copy.deepcopy(evidencia) | {  # noqa: B023
                        "anterior": {"principal": ANCLA["principal"], "cursos": ANCLA["cursos"]}
                    }
                    consumidor.actual["fase"] = "preparada"  # noqa: B023

                def cursos(*_args: object) -> None:
                    if consumidor.actual["fase"] == "preparada":  # noqa: B023
                        consumidor.actual.update(  # noqa: B023
                            {
                                "fase": "cursos-confirmado",
                                "versionIdCursos": CURSOS["versionId"],
                                "deploymentIdCursos": CURSOS["deploymentId"],
                            }
                        )

                def confirmar(_consumidor: object, _base: object) -> None:
                    exigir(proveedor.activo == FINAL)  # noqa: B023
                    consumidor.actual.update({"fase": "confirmada", "deploymentId": DEPLOYMENT_NUEVO})  # noqa: B023

                modulo = "plataforma_datos.orquestacion.ciclo_dos_ranuras."
                with (
                    patch(modulo + "recuperar_trabajo", return_value=(indice, b'{"resultado":"validado"}')),
                    patch(modulo + "Consumidor", return_value=consumidor),
                    patch(modulo + "cumplir_cierre", return_value=None),
                    patch(modulo + "fijar_modo"),
                    patch(modulo + "conservar_comprobante"),
                    patch(modulo + "conservar_retorno"),
                    patch(modulo + "AdaptadorVersiones", return_value=SimpleNamespace()),
                    patch(modulo + "ClienteRanuras", return_value=autoridad),
                    patch(modulo + "_preparar_reserva", side_effect=reservar),
                    patch(modulo + "_recuperar_reserva", return_value=(ANCLA, pareja, {"B": Path(nombre)}, "9" * 64)),
                    patch(modulo + "_resolver", return_value=EVIDENCIA),
                    patch(modulo + "AdaptadorRanuras", return_value=proveedor),
                    patch(modulo + "_preparar", side_effect=preparar),
                    patch(modulo + "publicar_cursos_doble", side_effect=cursos),
                    patch(modulo + "_confirmar", side_effect=confirmar),
                ):
                    if corte:
                        with self.assertRaises(OSError):
                            activar_trabajo(configuracion, object(), object(), dos_ranuras=True)
                    if corte:
                        ejecucion.recuperacion_activacion = True
                    resultado = activar_trabajo(
                        configuracion, object(), object(), dos_ranuras=True, recuperar=bool(corte)
                    )
                self.assertEqual(resultado["fase"], "confirmada")
                if corte:
                    self.assertEqual(consumidor.actual["recuperacion"]["intento"], "2")
                self.assertEqual(
                    proveedor.efectos, ["subir-intermedio", "promover-intermedio", "subir-final", "promover-final"]
                )
                self.assertGreaterEqual(autoridad.sondas, 1)

    def test_reserva_fija_ambos_despliegues_y_pareja_antes_de_continuar(self) -> None:
        """La respuesta CAS liga la reserva a los datos del plan y a la web anterior."""
        from plataforma_datos.orquestacion.ciclo_dos_ranuras import _preparar_reserva
        from plataforma_datos.orquestacion.pruebas.test_almacen_trabajos import Memoria

        anterior = ANCLA["artefacto"]
        previa = {
            "fase": "confirmada",
            "versionId": VERSION,
            "deploymentId": DEPLOYMENT,
            "versionIdCursos": VERSION,
            "deploymentIdCursos": DEPLOYMENT,
            "evidencia": {"artefacto": anterior, "generacion": ANCLA["generacionAnterior"]},
            "trabajo": ANCLA["actaAnterior"],
        }
        consumidor = ConsumidorSimulado()
        consumidor.estado = {"revision": 9, "ultimaActivacion": previa}
        consumidor.cliente = object()
        consumidor.configuracion = SimpleNamespace(
            ejecucion=SimpleNamespace(variante_cloudflare="oficial", recuperacion_activacion=False)
        )
        estado = {"deploymentId": DEPLOYMENT, "versiones": [{"versionId": VERSION, "porcentaje": 100}]}
        base = SimpleNamespace(operar=lambda *_a, **_kw: estado)
        rutas = {"A": Path("/a"), "B": Path("/b")}
        pareja = {"sha256Pareja": ANCLA["sha256Pareja"], "recursos": {}}
        descriptor_nuevo = {"sha256ManifiestoPaquete": ANCLA["sha256ManifiestoPaquete"]}
        descriptor_viejo = {"sha256ManifiestoDispositivo": "9" * 64}
        autoridad = SimpleNamespace(reservar=lambda solicitud, ancla: {"estado": "aplicado", "activacion": {}})
        actual = {"fase": "reservada", "trabajo": REF}
        modulo = "plataforma_datos.orquestacion.ciclo_dos_ranuras."
        almacen = Memoria()
        with (
            patch(modulo + "ClienteRanuras", return_value=autoridad),
            patch(modulo + "leer_selector_version", return_value=b"export const ranuraActiva = 'A';\n"),
            patch(modulo + "descriptor_de_la_variante", side_effect=[descriptor_nuevo, descriptor_viejo]),
            patch(modulo + "_montar", return_value=(pareja, rutas)),
            patch(modulo + "AdaptadorRanuras") as adaptador,
            patch(modulo + "leer_estado", return_value={"revision": 10, "ultimaActivacion": actual}),
        ):
            ancla, resultado, _, _ = _preparar_reserva(consumidor, base, almacen, Path("/tmp"), CANDIDATO)
        self.assertEqual(len(almacen.objetos), 1)
        self.assertIn(b'"modo":"dos-ranuras"', next(iter(almacen.objetos.values())))
        self.assertEqual(ancla, ANCLA)
        self.assertEqual(resultado, pareja)
        adaptador.return_value.comprobar_anterior.assert_called_once_with(ANCLA, ANCLA["cursos"])
        self.assertEqual(consumidor.actual, actual)

    def test_reconstruccion_rechaza_pareja_o_candidato_distintos(self) -> None:
        """Una recuperación no sustituye el ancla durable por una pareja nueva."""
        from plataforma_datos.orquestacion.ciclo_dos_ranuras import _recuperar_reserva
        from plataforma_datos.orquestacion.contrato_activacion import ErrorActivacion

        consumidor = ConsumidorSimulado()
        consumidor.configuracion = SimpleNamespace(
            ejecucion=SimpleNamespace(variante_cloudflare="oficial", recuperacion_activacion=False)
        )
        autoridad = SimpleNamespace(leer=lambda _r: {"ancla": ANCLA, "progreso": {}})
        modulo = "plataforma_datos.orquestacion.ciclo_dos_ranuras."
        descriptor = {"sha256ManifiestoDispositivo": "9" * 64}
        with (
            patch(modulo + "descriptor_de_la_variante", return_value=descriptor),
            patch(modulo + "_montar", return_value=({"sha256Pareja": "f" * 64}, {})),
            self.assertRaises(ErrorActivacion),
        ):
            _recuperar_reserva(consumidor, autoridad, object(), Path("/tmp"), CANDIDATO)
        with self.assertRaises(ErrorActivacion):
            _recuperar_reserva(consumidor, autoridad, object(), Path("/tmp"), ANCLA["artefacto"])

    def test_primera_provision_y_cambio_codigo_no_inician_ciclo_diario(self) -> None:
        """La transición nativa previa es obligatoria antes de crear el montaje o la reserva."""
        from plataforma_datos.orquestacion.ciclo_dos_ranuras import _preparar_reserva
        from plataforma_datos.orquestacion.contrato_activacion import ErrorActivacion

        consumidor = ConsumidorSimulado()
        consumidor.cliente = object()
        consumidor.configuracion = SimpleNamespace(
            ejecucion=SimpleNamespace(variante_cloudflare="oficial", recuperacion_activacion=False)
        )
        estado = {"deploymentId": DEPLOYMENT, "versiones": [{"versionId": VERSION, "porcentaje": 100}]}
        base = SimpleNamespace(operar=lambda *_a, **_kw: estado)
        modulo = "plataforma_datos.orquestacion.ciclo_dos_ranuras."
        with (
            patch(modulo + "ClienteRanuras"),
            patch(modulo + "_montar") as montar,
            self.assertRaisesRegex(ErrorActivacion, "primera provisión"),
        ):
            _preparar_reserva(consumidor, base, object(), Path("/tmp"), CANDIDATO)
        montar.assert_not_called()
        consumidor.estado["ultimaActivacion"] = {
            "fase": "confirmada",
            "versionId": VERSION,
            "deploymentId": DEPLOYMENT,
            "versionIdCursos": VERSION,
            "deploymentIdCursos": DEPLOYMENT,
            "evidencia": {"artefacto": ANCLA["artefacto"]},
        }
        candidato = {**CANDIDATO, "revisionCodigo": "a" * 40}
        with (
            patch(modulo + "ClienteRanuras"),
            patch(modulo + "leer_selector_version", return_value=b"export const ranuraActiva = 'A';\n"),
            patch(modulo + "_montar") as montar,
            self.assertRaisesRegex(ErrorActivacion, "cambio de código"),
        ):
            _preparar_reserva(consumidor, base, object(), Path("/tmp"), candidato)
        montar.assert_not_called()

    def test_reconciliacion_solo_observa_versiones_y_nunca_repite_efectos(self) -> None:
        """Los cuatro estados inciertos avanzan por lectura única, sin llamar a subir o promover."""
        from unittest.mock import Mock

        from plataforma_datos.orquestacion.ciclo_dos_ranuras import _reconciliar_doble

        for fase, esperado in (("subiendo-cursos", "cursos-subida"), ("subiendo", "subida")):
            with self.subTest(fase=fase):
                consumidor = ConsumidorSimulado()
                consumidor.estado["ultimaActivacion"] = {"fase": fase}
                doble = SimpleNamespace(
                    comprobar_anterior=Mock(),
                    buscar_cursos=Mock(return_value=[NUEVA]),
                    buscar_final=Mock(return_value=[FINAL]),
                    subir_cursos=Mock(),
                    subir_final=Mock(),
                    promover_intermedio=Mock(),
                )
                _reconciliar_doble(consumidor, object(), doble, ANCLA)
                self.assertEqual(consumidor.actual["fase"], esperado)
                doble.subir_cursos.assert_not_called()
                doble.subir_final.assert_not_called()
                doble.promover_intermedio.assert_not_called()

        for fase in ("promoviendo-cursos", "promoviendo"):
            with self.subTest(fase=fase):
                consumidor = ConsumidorSimulado()
                consumidor.estado["ultimaActivacion"] = {"fase": fase}
                doble = SimpleNamespace(base=object(), promover_intermedio=Mock())
                modulo = "plataforma_datos.orquestacion.ciclo_dos_ranuras."
                with patch(modulo + "_confirmar_cursos") as cursos, patch(modulo + "_confirmar") as principal:
                    _reconciliar_doble(consumidor, object(), doble, ANCLA)
                self.assertEqual(cursos.call_count, int(fase == "promoviendo-cursos"))
                self.assertEqual(principal.call_count, int(fase == "promoviendo"))
                doble.promover_intermedio.assert_not_called()

    def test_reconciliacion_intermedia_fija_observacion_sin_subida_ni_despliegue(self) -> None:
        """La fase adicional usa el mismo principio de una sola observación."""
        from unittest.mock import Mock

        from plataforma_datos.orquestacion.ciclo_dos_ranuras import _reconciliar_doble

        for fase in ("subiendo-intermedio", "promoviendo-intermedio"):
            with self.subTest(fase=fase):
                consumidor = ConsumidorSimulado()
                consumidor.estado["ultimaActivacion"] = {
                    "fase": "cursos-confirmado",
                    "versionIdCursos": CURSOS["versionId"],
                    "deploymentIdCursos": CURSOS["deploymentId"],
                }
                progreso = {"fase": fase, "revision": 1, "versionIntermedia": NUEVA}
                autoridad = SimpleNamespace(leer=Mock(return_value={"ancla": ANCLA, "progreso": progreso}), paso=Mock())
                doble = SimpleNamespace(
                    comprobar_anterior=Mock(),
                    buscar_intermedio=Mock(return_value=[NUEVA]),
                    observar_intermedio=Mock(return_value=DEPLOYMENT_NUEVO),
                    subir_intermedio=Mock(),
                    promover_intermedio=Mock(),
                )
                _reconciliar_doble(consumidor, autoridad, doble, ANCLA)
                autoridad.paso.assert_called_once()
                doble.subir_intermedio.assert_not_called()
                doble.promover_intermedio.assert_not_called()

    def test_candidato_invalido_antes_de_efectos_conserva_rechazo_nativo(self) -> None:
        """Tras reservar, una evidencia inválida se rechaza por la misma vía nativa, sin subir nada."""
        from unittest.mock import Mock

        from plataforma_datos.orquestacion.ciclo_dos_ranuras import _ejecutar_doble
        from plataforma_datos.orquestacion.contrato_activacion import CandidatoNoVerificable

        consumidor = ConsumidorSimulado()
        consumidor.estado["ultimaActivacion"] = {"fase": "reservada", "trabajo": REF}
        with tempfile.TemporaryDirectory() as nombre:
            consumidor.configuracion = SimpleNamespace(ejecucion=SimpleNamespace(directorio_trabajo=Path(nombre)))
            consumidor.cliente = object()
            modulo = "plataforma_datos.orquestacion.ciclo_dos_ranuras."
            with (
                patch(modulo + "AdaptadorVersiones", return_value=SimpleNamespace()),
                patch(modulo + "ClienteRanuras"),
                patch(
                    modulo + "_recuperar_reserva", return_value=(ANCLA, {"recursos": {}}, {"B": Path(nombre)}, "9" * 64)
                ),
                patch(modulo + "conservar_comprobante"),
                patch(modulo + "_resolver", side_effect=CandidatoNoVerificable("inválido")),
                patch(modulo + "_rechazar_sin_efectos") as rechazar,
                patch(modulo + "publicar_cursos_doble", new=Mock()) as cursos,
                self.assertRaises(CandidatoNoVerificable),
            ):
                _ejecutar_doble(consumidor, object(), "activar", CANDIDATO)
            rechazar.assert_called_once()
            cursos.assert_not_called()

    def test_entrada_doble_no_adopta_ejecucion_marcada_nativa(self) -> None:
        """Aunque cambie el modo en el intento dos, la marca inicial impide tocar el proveedor."""
        from plataforma_datos.orquestacion.contrato_activacion import ErrorActivacion
        from plataforma_datos.orquestacion.modo_activacion import fijar_modo
        from plataforma_datos.orquestacion.pruebas.test_almacen_trabajos import Memoria

        consumidor = ConsumidorSimulado()
        almacen = Memoria()
        fijar_modo(consumidor, almacen, doble=False, modo="activar")
        consumidor.estado["ultimaActivacion"] = {"fase": "preparada", "trabajo": REF}
        ejecucion = SimpleNamespace(
            solicitud_id=REF["solicitudId"],
            revision_reserva=1,
            run_id="123",
            revision_codigo="1" * 40,
            accion="actualizar-datos",
            recuperacion_activacion=True,
        )
        configuracion = SimpleNamespace(ejecucion=ejecucion)
        indice = {"revisionCodigo": "1" * 40, "accion": "actualizar-datos", "artefacto": CANDIDATO}
        modulo = "plataforma_datos.orquestacion.ciclo_dos_ranuras."
        with (
            patch(modulo + "recuperar_trabajo", return_value=(indice, b'{"resultado":"validado"}')),
            patch(modulo + "Consumidor", return_value=consumidor),
            patch(modulo + "AdaptadorVersiones") as proveedor,
            self.assertRaises(ErrorActivacion),
        ):
            activar_trabajo(configuracion, object(), almacen, dos_ranuras=True, recuperar=True)
        proveedor.assert_not_called()
        self.assertEqual(consumidor.actual["fase"], "preparada")
