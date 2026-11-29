"""Un módulo en ámbar que se recompone sin descargar no hace que el candidato rechace el ciclo.

Recorre el código real (planificador, actualizar, registrar_estado, estado_panel y candidato); solo los procesos
externos son dobles. El reloj del ciclo se fija con FARO_INSTANTE, días seguidos a las 04:15 UTC como la tarea
programada (src/administracion/programada.ts).

- Con su consulta remota fallida, la recomposición conserva el registro anterior (el reintento sigue pendiente) y el
  candidato lo acepta: consumidor arrastrado (camino 1) y fuente local del plan (camino 2).
- Sin consulta remota fallida, el ámbar vino de una recomposición: la siguiente lo cuenta o lo resuelve, también en el
  reintento de pendientes locales (camino 3).
- El candidato sigue exigiendo este intento a quien publica, queda en rojo, estaba en verde, descargó o es el paquete.
"""

import json
import os
import shutil
import tempfile
import unittest
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest import mock

from plataforma_datos.comun import instante_del_ciclo
from plataforma_datos.orquestacion import actualizar, candidato, comprobaciones_remotas
from plataforma_datos.orquestacion.estado_de_la_actualizacion import AMBAR, ARCHIVO, ROJO, VERDE
from plataforma_datos.orquestacion.modulos import PAQUETE
from plataforma_datos.orquestacion.piezas_de_la_actualizacion import CARPETA_DE_INFORMES
from plataforma_datos.orquestacion.pruebas.test_actualizacion_por_modulos import VALIDADOS
from plataforma_datos.orquestacion.pruebas.test_actualizar import PAQUETE_VIGENTE, escribir_paquete
from plataforma_datos.orquestacion.pruebas.test_candidato import EjecutorCandidato, preparar

POR_MODULO = {adaptador.__name__: nombre for nombre, adaptador in actualizar.FUENTES_EN_ORDEN}
NO_VERIFICABLE = ("rechazado", "candidato_no_verificable")
CAMPOS_DE_ETAPA = 4  # python -m <adaptador> <etapa>


class Corte(BaseException):
    """El proceso se corta: nada lo captura, como una señal que mata la actualización."""


class EjecutorPorRondas(EjecutorCandidato):
    """Como EjecutorCandidato, con contenido propio de cada ronda.

    - «preparar» escribe «nuevo <fuente> <ronda>»: lo que se descarga o se recompone cambia cada día.
    - `falla`: la primera «validar» de la fuente falla y la de `actualizar.revalidar`, sobre lo publicado, pasa: ámbar.
    - `rojo`: todas sus «validar» fallan, también la de lo publicado con las entradas nuevas: rojo.
    - `igual`: «preparar» deja los bytes ya publicados (sin cambios).
    - `no_verifica`: las comprobaciones del producto fallan y el paquete no queda preparado.
    - `corte`: el proceso se corta al empezar la descarga de la fuente (Corte).
    """

    def __init__(  # noqa: PLR0913 - cada etapa simulada es un parámetro con nombre.
        self,
        raiz: Path,
        ronda: int,
        *,
        falla: tuple[str, ...] = (),
        rojo: tuple[str, ...] = (),
        igual: tuple[str, ...] = (),
        no_verifica: bool = False,
        corte: tuple[str, ...] = (),
    ) -> None:
        super().__init__()
        self.raiz, self.ronda, self.no_verifica = raiz, ronda, no_verifica
        self.falla, self.rojo, self.igual = set(falla), set(rojo), set(igual)
        self.validaciones: dict[str, int] = {}
        self.corte = set(corte)

    def __call__(self, orden: list[str], area: Path) -> actualizar.Resultado:
        """Responde como EjecutorCandidato salvo en las etapas y comprobaciones elegidas.

        Returns:
            El resultado simulado de la orden.

        Raises:
            Corte: Al empezar la descarga de una fuente de `corte`.
        """
        etapa = _etapa(orden)
        if etapa is not None and etapa[1] == "descargar" and etapa[0] in self.corte:
            raise Corte
        if etapa is not None and etapa[1] == "validar":
            self.validaciones[etapa[0]] = self.validaciones.get(etapa[0], 0) + 1
            if etapa[0] in self.rojo or (etapa[0] in self.falla and self.validaciones[etapa[0]] == 1):
                self.ordenes.append(orden)
                return actualizar.Resultado(1, "la versión recompuesta no valida (simulado)")
        if self.no_verifica and tuple(orden) == tuple(actualizar.COMPROBACIONES[0].orden):
            self.ordenes.append(orden)
            return actualizar.Resultado(1, "fallo simulado")
        resultado = super().__call__(orden, area)
        if etapa is not None and etapa[1] == "preparar":
            destino = area / VALIDADOS[etapa[0]] / "v.json"
            if etapa[0] in self.igual:
                destino.write_bytes((self.raiz / VALIDADOS[etapa[0]] / "v.json").read_bytes())
            else:
                destino.write_text(f"nuevo {etapa[0]} {self.ronda}", encoding="utf-8")
        if "plataforma_datos.orquestacion.exportar_paquete" in orden:
            shutil.rmtree(area / "datos")
            escribir_paquete(
                area / "datos", {**PAQUETE_VIGENTE, "cambra.json": {"filas": list(range(1, 7 + self.ronda))}}
            )
        return resultado

    def etapas(self, fuente: str) -> list[str]:
        """Las etapas que la fuente ejecutó en el ciclo, en orden.

        Returns:
            «descargar», «preparar» y «validar» según las haya ejecutado.
        """
        return [etapa[1] for orden in self.ordenes if (etapa := _etapa(orden)) and etapa[0] == fuente]


def _etapa(orden: list[str]) -> tuple[str, str] | None:
    if len(orden) >= CAMPOS_DE_ETAPA and orden[2] in POR_MODULO and orden[3] in ("descargar", "preparar", "validar"):
        return POR_MODULO[orden[2]], orden[3]
    return None


class Base(unittest.TestCase):
    """Días seguidos en la misma raíz candidata; el día 0 es cuatro días antes de hoy, a las 04:15 UTC."""

    def setUp(self) -> None:
        """Prepara la raíz candidata y la historia común de la clase."""
        temporal = tempfile.TemporaryDirectory()
        self.addCleanup(temporal.cleanup)
        self.raiz = Path(temporal.name).resolve() / "candidato"
        preparar(self.raiz)
        for parche in (mock.patch.object(actualizar.time, "sleep"), mock.patch.dict(os.environ, {"FARO_AVISO": ""})):
            parche.start()
            self.addCleanup(parche.stop)
        self.dia0 = datetime.now(UTC).replace(hour=4, minute=15, second=0, microsecond=0) - timedelta(days=4)
        self.seleccion: actualizar.Opciones | None = None

    def instante(self, dia: int, horas: int = 0) -> str:
        """El instante del día `dia` (más `horas`), como lo guarda estado.json.

        Returns:
            El instante en ISO 8601 UTC, a segundos.
        """
        return (self.dia0 + timedelta(days=dia, hours=horas)).isoformat(timespec="seconds")

    def ciclo(
        self,
        dia: int,
        accion: str,
        *,
        horas: int = 0,
        ronda: int | None = None,
        candidato_kw: dict[str, object] | None = None,
        **opciones: tuple[str, ...] | bool,
    ) -> tuple[dict, EjecutorPorRondas]:
        """Ejecuta la acción del candidato con el reloj del ciclo fijado; anota la selección que calculó el motor.

        `ronda` cambia el contenido que se prepara sin cambiar el instante; `candidato_kw` va a ejecutar_candidato.

        Returns:
            El recibo y el ejecutor con las órdenes del ciclo.
        """
        ejecutor = EjecutorPorRondas(self.raiz, dia if ronda is None else ronda, **opciones)
        seleccionar = actualizar._opciones_programadas

        def anotar(raiz: Path, pedidas: actualizar.Opciones, ahora: datetime) -> actualizar.Opciones | None:
            self.seleccion = seleccionar(raiz, pedidas, ahora)
            return self.seleccion

        instante = self.instante(dia, horas).replace("+00:00", "Z")
        with (
            mock.patch.dict(os.environ, {instante_del_ciclo.VARIABLE: instante}),
            mock.patch.object(actualizar, "_opciones_programadas", anotar),
        ):
            recibo = candidato.ejecutar_candidato(self.raiz, accion, ejecutor, **(candidato_kw or {}))
        return recibo, ejecutor

    def registro(self, modulo: str) -> dict:
        """El registro de `modulo` en estado.json.

        Returns:
            Sus campos, tal como están escritos.
        """
        return json.loads((self.raiz / CARPETA_DE_INFORMES / ARCHIVO).read_text(encoding="utf-8"))["modulos"][modulo]

    def fallos_remotos(self, fuente: str) -> int:
        """Los fallos remotos seguidos de la fuente en el registro de comprobaciones.

        Returns:
            La cuenta guardada; 0 si nunca tuvo un intento remoto.
        """
        return comprobaciones_remotas.fallos_registrados(comprobaciones_remotas.leer_registro(self.raiz), fuente)

    def assert_validado(self, recibo: dict, veredicto: str) -> None:
        """El candidato validó el ciclo con este veredicto y una versión del paquete."""
        self.assertEqual((recibo["resultado"], recibo["error"], recibo["veredicto"]), ("validado", None, veredicto))
        self.assertIsNotNone(recibo["huellaPaquete"])

    def assert_registra(self, modulo: str, dia: int, veredicto: str, fallos: int) -> None:
        """El registro de `modulo` es el de este día, con su veredicto, sus fallos y su reintento."""
        registro = self.registro(modulo)
        proximo = self.instante(dia + 1) if fallos else None
        self.assertEqual(
            (registro["ultimo_intento_utc"], registro["veredicto"], registro["fallos_seguidos"]),
            (self.instante(dia), veredicto, fallos),
        )
        self.assertEqual(registro["proximo_reintento_utc"], proximo)

    def con_registro_antiguo(
        self, modulo: str, dia: int, accion: str, **opciones: tuple[str, ...] | bool
    ) -> tuple[dict, EjecutorPorRondas]:
        """El ciclo con un registrar_estado que deja a `modulo` su registro anterior.

        Returns:
            El recibo y el ejecutor del ciclo.
        """
        registrar: Callable[..., Path] = actualizar.registrar_estado

        def sin_registrar(raiz: Path, *argumentos: object, **nombrados: object) -> Path:
            ruta = raiz / CARPETA_DE_INFORMES / ARCHIVO
            anterior = json.loads(ruta.read_text(encoding="utf-8"))["modulos"][modulo]
            registrar(raiz, *argumentos, **nombrados)
            estado = json.loads(ruta.read_text(encoding="utf-8"))
            estado["modulos"][modulo] = anterior
            ruta.write_text(json.dumps(estado, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            return ruta

        with mock.patch.object(actualizar, "registrar_estado", sin_registrar):
            return self.ciclo(dia, accion, **opciones)

    def ambar_local(self, modulo: str) -> None:
        """Deja a `modulo` en ámbar por una recomposición, sin ninguna consulta remota fallida."""
        recibo, _ejecutor = self.ciclo(0, "actualizar-datos")
        self.assert_validado(recibo, VERDE)
        recibo, ejecutor = self.ciclo(1, "comprobar-programada", falla=(modulo,))
        self.assert_validado(recibo, AMBAR)
        self.assertNotIn("descargar", ejecutor.etapas(modulo))
        self.assert_registra(modulo, 1, AMBAR, 1)
        self.assertEqual(self.fallos_remotos(modulo), 0, "ninguna consulta remota falló")


class ConsultaRemotaFallida(Base):
    """Día 0: actualizar-datos descarga nombres y su versión nueva no valida: ámbar con la consulta remota fallida."""

    def setUp(self) -> None:
        """Prepara la raíz candidata y la historia común de la clase."""
        super().setUp()
        recibo, ejecutor = self.ciclo(0, "actualizar-datos", falla=("nombres",))
        self.assert_validado(recibo, AMBAR)
        self.assertEqual(ejecutor.etapas("nombres"), ["descargar", "preparar", "validar", "validar"])
        self.assert_registra("nombres", 0, AMBAR, 1)
        self.assertEqual(self.fallos_remotos("nombres"), 1)
        self.antes, self.remotos = self.registro("nombres"), 1

    def assert_conserva(self, ejecutor: EjecutorPorRondas) -> None:
        """El módulo nombres se recompuso sin descargar y su registro y su consulta fallida siguen como antes."""
        self.assertNotIn("descargar", ejecutor.etapas("nombres"), "se recompone sin descargar")
        self.assertEqual(self.registro("nombres"), self.antes, "el reintento de la consulta sigue pendiente")
        self.assertEqual(self.fallos_remotos("nombres"), self.remotos)

    def test_camino_1_consumidor_arrastrado_que_vuelve_a_fallar_conserva_el_reintento_y_se_valida(self) -> None:
        """Camino 1 consumidor arrastrado que vuelve a fallar conserva el reintento y se valida."""
        recibo, ejecutor = self.ciclo(1, "actualizar-cursos", falla=("nombres",))
        self.assertNotIn("nombres", self.seleccion.solo, "nombres entra arrastrado por formacion")
        self.assert_validado(recibo, AMBAR)
        self.assert_conserva(ejecutor)

    def test_camino_1_consumidor_arrastrado_sin_cambios_conserva_el_reintento_y_se_valida(self) -> None:
        """Camino 1 consumidor arrastrado sin cambios conserva el reintento y se valida."""
        recibo, ejecutor = self.ciclo(1, "actualizar-cursos", igual=("nombres",))
        self.assertNotIn("nombres", self.seleccion.solo)
        self.assert_validado(recibo, VERDE)
        self.assert_conserva(ejecutor)

    def test_camino_2_fuente_local_del_plan_conserva_el_reintento_y_se_valida(self) -> None:
        """Un paquete sin preparar pide recomponer todo: nombres entra en el plan sin descargar su fuente."""
        recibo, _ejecutor = self.ciclo(0, "actualizar-datos", horas=1, falla=("nombres",), no_verifica=True)
        self.assertEqual((recibo["resultado"], recibo["error"]), ("rechazado", "actualizacion_no_admitida"))
        self.assertTrue(comprobaciones_remotas.leer_registro(self.raiz)["reconstruccion_pendiente"])
        self.antes, self.remotos = self.registro("nombres"), 2
        self.assertEqual((self.antes["veredicto"], self.antes["fallos_seguidos"]), (AMBAR, 2))
        self.assertEqual(self.fallos_remotos("nombres"), 2)
        recibo, ejecutor = self.ciclo(1, "actualizar-cursos", falla=("nombres",))
        self.assertIn("nombres", self.seleccion.solo)
        self.assertIn("nombres", self.seleccion.sin_descargar)
        self.assert_validado(recibo, AMBAR)
        self.assert_conserva(ejecutor)

    def test_control_si_el_consumidor_publica_registra_este_intento(self) -> None:
        """Control si el consumidor publica registra este intento."""
        recibo, _ejecutor = self.ciclo(1, "actualizar-cursos")
        self.assert_validado(recibo, VERDE)
        self.assert_registra("nombres", 1, VERDE, 0)

    def test_control_si_queda_en_rojo_registra_este_intento_y_no_se_admite(self) -> None:
        """Control si queda en rojo registra este intento y no se admite."""
        recibo, _ejecutor = self.ciclo(1, "actualizar-cursos", rojo=("nombres",))
        self.assertEqual((recibo["resultado"], recibo["error"]), ("rechazado", "actualizacion_no_admitida"))
        self.assertEqual(self.registro("nombres")["veredicto"], ROJO)
        self.assertEqual(self.registro("nombres")["ultimo_intento_utc"], self.instante(1))

    def test_control_un_verde_recompuesto_registra_este_intento(self) -> None:
        """Tras publicar sigue la consulta fallida; recomponerlo sin cambios registra el intento: no esperaba nada."""
        self.ciclo(1, "actualizar-cursos")
        recibo, _ejecutor = self.ciclo(2, "actualizar-cursos", igual=("nombres",))
        self.assert_validado(recibo, VERDE)
        self.assert_registra("nombres", 2, VERDE, 0)
        self.assertEqual(self.fallos_remotos("nombres"), 1)


class RegistroAntiguo(Base):
    """El candidato rechaza un registro que no es de este intento fuera del caso exacto de conservación."""

    def setUp(self) -> None:
        """Prepara la raíz candidata y la historia común de la clase."""
        super().setUp()
        recibo, _ejecutor = self.ciclo(0, "actualizar-datos", falla=("nombres",))
        self.assert_validado(recibo, AMBAR)

    def test_un_modulo_descargado_con_su_ambar_anterior_no_se_admite(self) -> None:
        """Un módulo descargado con su ámbar anterior no se admite."""
        recibo, ejecutor = self.con_registro_antiguo("nombres", 1, "comprobar-programada", falla=("nombres",))
        self.assertIn("descargar", ejecutor.etapas("nombres"))
        self.assertEqual(self.registro("nombres")["ultimo_intento_utc"], self.instante(0))
        self.assertEqual((recibo["resultado"], recibo["error"]), NO_VERIFICABLE)

    def test_un_verde_recompuesto_con_su_registro_anterior_no_se_admite(self) -> None:
        """Un verde recompuesto con su registro anterior no se admite."""
        self.ciclo(1, "actualizar-cursos")
        recibo, ejecutor = self.con_registro_antiguo("nombres", 2, "actualizar-cursos", igual=("nombres",))
        self.assertNotIn("descargar", ejecutor.etapas("nombres"))
        self.assertEqual(self.fallos_remotos("nombres"), 1)
        self.assertEqual((recibo["resultado"], recibo["error"]), NO_VERIFICABLE)

    def test_el_paquete_con_su_registro_anterior_no_se_admite(self) -> None:
        """El paquete con su registro anterior no se admite."""
        recibo, _ejecutor = self.con_registro_antiguo(PAQUETE, 1, "actualizar-cursos", falla=("nombres",))
        self.assertEqual(self.registro(PAQUETE)["ultimo_intento_utc"], self.instante(0))
        self.assertEqual((recibo["resultado"], recibo["error"]), NO_VERIFICABLE)


class AmbarLocal(Base):
    """Día 0: actualizar-datos, todo verde. Día 1: la programada arrastra al módulo y su recomposición no valida."""

    def test_camino_1_consumidor_arrastrado_que_vuelve_a_fallar_cuenta_el_fallo(self) -> None:
        """Camino 1 consumidor arrastrado que vuelve a fallar cuenta el fallo."""
        self.ambar_local("perfiles")
        recibo, _ejecutor = self.ciclo(2, "comprobar-programada", falla=("perfiles",))
        self.assertNotIn("perfiles", self.seleccion.solo)
        self.assert_validado(recibo, AMBAR)
        self.assert_registra("perfiles", 2, AMBAR, 2)

    def test_camino_1_consumidor_arrastrado_que_vuelve_a_validar_resuelve_el_ambar(self) -> None:
        """Camino 1: el consumidor arrastrado que vuelve a validar resuelve el ámbar."""
        self.ambar_local("perfiles")
        recibo, _ejecutor = self.ciclo(2, "comprobar-programada", igual=("perfiles",))
        self.assert_validado(recibo, VERDE)
        self.assert_registra("perfiles", 2, VERDE, 0)

    def test_camino_2_fuente_local_del_plan_cuenta_el_fallo(self) -> None:
        """Camino 2 fuente local del plan cuenta el fallo."""
        self.ambar_local("perfiles")
        recibo, _ejecutor = self.ciclo(2, "actualizar-datos", falla=("perfiles",))
        self.assertIn("perfiles", self.seleccion.sin_descargar)
        self.assert_validado(recibo, AMBAR)
        self.assert_registra("perfiles", 2, AMBAR, 2)

    def test_camino_3_el_reintento_local_cuenta_el_fallo_y_despues_lo_resuelve(self) -> None:
        """El módulo nombres tiene fuente con red, pero su ámbar es local: el reintento lo cuenta y lo resuelve."""
        self.ambar_local("nombres")
        recibo, ejecutor = self.ciclo(2, "reintentar-pendientes", falla=("nombres",))
        self.assertEqual(ejecutor.etapas("nombres"), ["preparar", "validar"])
        self.assert_validado(recibo, AMBAR)
        self.assert_registra("nombres", 2, AMBAR, 2)
        recibo, _ejecutor = self.ciclo(2, "reintentar-pendientes", horas=1)
        self.assertEqual(recibo["resultado"], "sin-pendientes", "el reintento vence mañana, no en cada ronda")
        recibo, _ejecutor = self.ciclo(3, "reintentar-pendientes", igual=("nombres",))
        self.assert_validado(recibo, VERDE)
        self.assert_registra("nombres", 3, VERDE, 0)
        recibo, _ejecutor = self.ciclo(3, "reintentar-pendientes", horas=1)
        self.assertEqual(recibo["resultado"], "sin-pendientes")


if __name__ == "__main__":
    unittest.main()
