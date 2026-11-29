"""Bordes del ámbar recompuesto: corte del reintento remoto, mismo instante, ensayo, guardas y modos de descarga.

Mismo arnés que test_candidato_ambar_recompuesto: código real y procesos externos dobles, días a las 04:15 UTC.
"""

import os
import tempfile
import unittest
from datetime import timedelta
from unittest import mock

from plataforma_datos.comun import instante_del_ciclo
from plataforma_datos.orquestacion import actualizar, candidato, comprobaciones_remotas
from plataforma_datos.orquestacion.descargas_en_paralelo import ModoDeLasFuentes
from plataforma_datos.orquestacion.estado_de_la_actualizacion import AMBAR, ROJO, VERDE, ResultadoDelModulo
from plataforma_datos.orquestacion.modulos import PAQUETE
from plataforma_datos.orquestacion.piezas_de_la_actualizacion import FUENTES
from plataforma_datos.orquestacion.pruebas.test_candidato_ambar_recompuesto import (
    NO_VERIFICABLE,
    Base,
    Corte,
    EjecutorPorRondas,
)


def area_en_la_prueba(caso: unittest.TestCase) -> None:
    """Un corte conserva el área a propósito: se crea en una carpeta de la prueba para no dejarla en TMPDIR."""
    carpeta = tempfile.TemporaryDirectory()
    caso.addCleanup(carpeta.cleanup)
    caso.enterContext(mock.patch.object(tempfile, "tempdir", carpeta.name))


class ConFalloRemoto(Base):
    """Día 0: actualizar-datos descarga nombres y no valida: ámbar con su consulta remota fallida."""

    def setUp(self) -> None:
        """Deja a nombres en ámbar con un fallo remoto."""
        super().setUp()
        recibo, _ejecutor = self.ciclo(0, "actualizar-datos", falla=("nombres",))
        self.assert_validado(recibo, AMBAR)
        self.antes = self.registro("nombres")
        self.assertEqual((self.antes["veredicto"], self.antes["fallos_seguidos"]), (AMBAR, 1))


class ReintentoRemotoCortado(ConFalloRemoto):
    """Hallazgo 1: el reintento remoto de hoy se corta antes de escribir estado.json."""

    def test_el_reintento_pendiente_no_se_recompone_en_cada_ronda_y_llega_al_dia_siguiente(self) -> None:
        """Ninguna ronda del mismo día lo recompone; el día UTC siguiente se descarga y se registra."""
        area_en_la_prueba(self)
        with self.assertRaises(Corte):
            self.ciclo(1, "comprobar-programada", corte=("nombres",))
        self.assertEqual(self.registro("nombres"), self.antes, "el corte no escribe estado.json")
        documento = comprobaciones_remotas.leer_registro(self.raiz)
        self.assertEqual(comprobaciones_remotas.fallos_remotos_seguidos(documento, "nombres"), 2)
        for horas in (1, 2):
            with self.subTest(ronda=horas):
                recibo, ejecutor = self.ciclo(1, "reintentar-pendientes", horas=horas, igual=("nombres",))
                self.assertEqual(recibo["resultado"], "sin-pendientes")
                self.assertEqual(ejecutor.etapas("nombres"), [])
                self.assertEqual(self.registro("nombres"), self.antes)
        recibo, ejecutor = self.ciclo(2, "reintentar-pendientes", igual=("nombres",))
        self.assertEqual(ejecutor.etapas("nombres"), ["descargar", "preparar", "validar"])
        self.assert_validado(recibo, VERDE)
        self.assert_registra("nombres", 2, VERDE, 0)


class RojoCortado(Base):
    """Hallazgo 2: un rojo vencido cuyo reintento remoto se corta el mismo día."""

    def test_el_rojo_se_recompone_ese_dia_y_no_vuelve_a_elegirse(self) -> None:
        """Un rojo no se conserva: la recomposición registra su intento y la ronda siguiente no lo repite."""
        area_en_la_prueba(self)
        recibo, _ejecutor = self.ciclo(0, "actualizar-datos", rojo=("nombres",))
        self.assertEqual((recibo["resultado"], recibo["error"]), ("rechazado", "actualizacion_no_admitida"))
        self.assertEqual(self.registro("nombres")["veredicto"], ROJO)
        with self.assertRaises(Corte):
            self.ciclo(1, "comprobar-programada", corte=("nombres",))
        self.assertEqual(self.registro("nombres")["veredicto"], ROJO)
        recibo, ejecutor = self.ciclo(1, "reintentar-pendientes", horas=1)
        self.assertEqual(ejecutor.etapas("nombres"), ["preparar", "validar"])
        self.assert_validado(recibo, VERDE)
        registro = self.registro("nombres")
        self.assertEqual((registro["ultimo_intento_utc"], registro["veredicto"]), (self.instante(1, 1), VERDE))
        recibo, _ejecutor = self.ciclo(1, "reintentar-pendientes", horas=2)
        self.assertEqual(recibo["resultado"], "sin-pendientes")


class SinConjuntoDeDescarga(Base):
    """Hallazgo 1: eurobarometro tiene red pero ningún conjunto «descargar»: ningún reintento remoto le llega."""

    def setUp(self) -> None:
        """Día 0 todo verde; día 1 una actualización manual lo descarga y no valida: fallo remoto y ámbar."""
        super().setUp()
        recibo, _ejecutor = self.ciclo(0, "actualizar-datos")
        self.assert_validado(recibo, VERDE)
        ejecutor = EjecutorPorRondas(self.raiz, 1, falla=("eurobarometro",))
        instante = self.instante(1).replace("+00:00", "Z")
        with mock.patch.dict(os.environ, {instante_del_ciclo.VARIABLE: instante}):
            actualizar.actualizar_con_resultado(self.raiz, actualizar.Opciones(solo=("eurobarometro",)), ejecutor)
        self.assertEqual(ejecutor.etapas("eurobarometro"), ["descargar", "preparar", "validar"])
        self.assert_registra("eurobarometro", 1, AMBAR, 1)
        self.assertEqual(self.fallos_remotos("eurobarometro"), 1)

    def test_el_reintento_de_pendientes_lo_recompone_y_cuenta_el_fallo(self) -> None:
        """Sin conjunto «descargar» nunca entra en los remotos: el reintento local es el único que le llega."""
        recibo, ejecutor = self.ciclo(2, "reintentar-pendientes", falla=("eurobarometro",))
        self.assertEqual(ejecutor.etapas("eurobarometro"), ["preparar", "validar"])
        self.assert_validado(recibo, AMBAR)
        self.assert_registra("eurobarometro", 2, AMBAR, 2)

    def test_una_recomposicion_que_valida_resuelve_su_ambar(self) -> None:
        """actualizar-datos lo recompone sin descargar: su ámbar no queda conservado para siempre."""
        recibo, ejecutor = self.ciclo(2, "actualizar-datos", igual=("eurobarometro",))
        self.assertNotIn("descargar", ejecutor.etapas("eurobarometro"))
        self.assert_validado(recibo, VERDE)
        self.assert_registra("eurobarometro", 2, VERDE, 0)


class MismoInstante(ConFalloRemoto):
    """Hallazgo 2: dos actualizaciones con el mismo FARO_INSTANTE."""

    def test_el_registro_conservado_del_mismo_segundo_se_admite(self) -> None:
        """nombres, arrastrado y sin cambios, conserva el registro de hace un instante: mismo segundo, otro intento."""
        recibo, ejecutor = self.ciclo(0, "actualizar-cursos", ronda=1, igual=("nombres",))
        self.assertNotIn("descargar", ejecutor.etapas("nombres"))
        self.assert_validado(recibo, VERDE)
        self.assertEqual(self.registro("nombres"), self.antes)


class Ensayo(Base):
    """Hallazgo 4: un ensayo no publica nada y no resuelve el reintento de un ámbar local."""

    def test_un_ensayo_sin_descarga_conserva_el_reintento_de_un_ambar_local(self) -> None:
        """El ámbar local de nombres sigue con su intento, sus fallos y su reintento tras un ensayo que valida."""
        self.ambar_local("nombres")
        antes = self.registro("nombres")
        opciones = actualizar.Opciones(ensayo=True, solo=("nombres",), sin_descargar=("nombres",))
        ejecutor = EjecutorPorRondas(self.raiz, 2)
        instante = self.instante(2).replace("+00:00", "Z")
        with mock.patch.dict(os.environ, {instante_del_ciclo.VARIABLE: instante}):
            intento = actualizar.actualizar_con_resultado(self.raiz, opciones, ejecutor)
        self.assertEqual(intento.resultados["nombres"], ResultadoDelModulo(VERDE, "ensayo: no se publica"))
        self.assertEqual(ejecutor.etapas("nombres"), ["preparar", "validar"])
        self.assertEqual(self.registro("nombres"), antes)


class GuardasDelCandidato(ConFalloRemoto):
    """Hallazgo 5: un registro ámbar anterior de un recompuesto solo se admite si ni publica ni queda en rojo."""

    def test_un_ambar_anterior_con_un_resultado_que_publica_no_se_admite(self) -> None:
        """nombres, arrastrado con su consulta fallida, publica: su registro debe ser de este intento."""
        recibo, ejecutor = self.con_registro_antiguo("nombres", 1, "actualizar-cursos")
        self.assertNotIn("nombres", self.seleccion.solo)
        self.assertNotIn("descargar", ejecutor.etapas("nombres"))
        self.assertEqual(self.registro("nombres"), self.antes)
        self.assertEqual((recibo["resultado"], recibo["error"]), NO_VERIFICABLE)

    def test_un_ambar_anterior_con_un_resultado_en_rojo_no_se_admite(self) -> None:
        """nombres, arrastrado con su consulta fallida, queda en rojo: su registro debe ser de este intento."""
        recibo, _ejecutor = self.con_registro_antiguo("nombres", 1, "actualizar-cursos", rojo=("nombres",))
        self.assertEqual(self.registro("nombres"), self.antes)
        self.assertEqual((recibo["resultado"], recibo["error"]), NO_VERIFICABLE)

    def test_el_paquete_nunca_conserva_su_registro_aunque_conste_como_recompuesto(self) -> None:
        """La única diferencia entre las dos filas es el nombre: el paquete queda fuera por su propia guarda."""
        comienzo = self.dia0 + timedelta(days=1)
        fila = {"ultimoIntento": self.instante(0).replace("+00:00", "Z"), "veredicto": AMBAR, "fallos": 1}
        intento = actualizar.ResultadoActualizacion(0, comienzo, None, {}, frozenset({"nombres", PAQUETE}))
        resultado = ResultadoDelModulo(VERDE, "sin cambios")
        self.assertTrue(candidato._registro_conservado("nombres", fila, resultado, intento))
        self.assertFalse(candidato._registro_conservado(PAQUETE, fila, resultado, intento))


class ModosDeDescarga(ConFalloRemoto):
    """Hallazgo 5: la misma conservación con descargas en paralelo y con todo sin descarga y validado reutilizado."""

    def test_con_descargas_en_paralelo_el_arrastrado_conserva_el_reintento_y_se_valida(self) -> None:
        """actualizar-cursos con descargas en paralelo: nombres, arrastrado, vuelve a fallar."""
        modo = {"fuentes": ModoDeLasFuentes(en_paralelo=True, en_serie=())}
        recibo, ejecutor = self.ciclo(1, "actualizar-cursos", candidato_kw=modo, falla=("nombres",))
        self.assertNotIn("descargar", ejecutor.etapas("nombres"))
        self.assert_validado(recibo, AMBAR)
        self.assertEqual(self.registro("nombres"), self.antes)

    def test_todo_sin_descarga_y_validado_reutilizado_conserva_el_reintento_y_se_valida(self) -> None:
        """Como el ensayo grabado: ninguna fuente descarga y nombres solo valida su versión vigente."""
        modo = {"sin_descargar": tuple(FUENTES), "reutilizar_validado": ("nombres",)}
        recibo, ejecutor = self.ciclo(1, "actualizar-datos", candidato_kw=modo, falla=("nombres",))
        self.assertEqual(ejecutor.etapas("nombres"), ["validar", "validar"])
        self.assert_validado(recibo, AMBAR)
        self.assertEqual(self.registro("nombres"), self.antes)


if __name__ == "__main__":
    unittest.main()
