"""Conexión de la publicación de Cursos con la máquina nativa de activación."""

import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from plataforma_datos.orquestacion.activacion_cursos_ranuras import publicar_cursos_doble
from plataforma_datos.orquestacion.contrato_activacion import ErrorActivacion
from plataforma_datos.orquestacion.pruebas.test_activacion_ranuras import ANCLA, NUEVA


class CursosRanurasTest(unittest.TestCase):
    """El proveedor es un doble; las fases y la máquina nativa son las del producto."""

    def test_subida_incierta_se_concilia_una_vez_por_inventario(self) -> None:
        """Una búsqueda única registra el acuse y pasa a la ruta nativa, sin nueva subida."""
        consumidor = SimpleNamespace(actual={"fase": "subiendo-cursos"})

        def paso(_operacion: str, paso: dict) -> str:
            consumidor.actual["fase"] = paso["tipo"]
            return "aplicado"

        consumidor.transicion = paso
        adaptador = SimpleNamespace(
            comprobar_anterior=Mock(), buscar_cursos=Mock(return_value=[NUEVA]), subir_cursos=Mock(), base=Mock()
        )
        with patch("plataforma_datos.orquestacion.activacion_cursos_ranuras._publicar") as publicar:
            publicar_cursos_doble(consumidor, adaptador, ANCLA)
        adaptador.subir_cursos.assert_not_called()
        publicar.assert_called_once()
        self.assertEqual(consumidor.actual["fase"], "cursos-subida")

    def test_ausencia_o_duplicidad_no_autoriza_efectos(self) -> None:
        """No se adivina el resultado de una subida sin UUID único."""
        for versiones in ([], [NUEVA, NUEVA]):
            consumidor = SimpleNamespace(actual={"fase": "subiendo-cursos"}, transicion=Mock())
            adaptador = SimpleNamespace(comprobar_anterior=Mock(), buscar_cursos=Mock(return_value=versiones))
            with self.subTest(versiones=versiones), self.assertRaises(ErrorActivacion):
                publicar_cursos_doble(consumidor, adaptador, ANCLA)
            consumidor.transicion.assert_not_called()
