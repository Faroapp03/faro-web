"""Comprueba qué lectores y qué revisiones habilitan una raíz de datos y su punto de retorno."""

import unittest
from datetime import UTC, datetime, timedelta

from plataforma_datos.orquestacion.raices_de_retencion import seleccionar

AHORA = datetime(2026, 1, 20, 12, tzinfo=UTC)


class SeleccionPruebas(unittest.TestCase):
    """Pruebas de caducidad, rollback, versión y consumidores explícitos."""

    def setUp(self) -> None:
        """Prepara dos publicaciones y dos formatos de retorno para el mismo catálogo."""
        self.v = "a" * 64
        self.a = "b" * 64
        self.c = "c" * 64
        self.p = {
            "baseOperativa": {"sha256Manifiesto": self.v},
            "vigente": {"generacion": {"sha256Manifiesto": self.v}, "artefacto": {"sha256Artefacto": "d" * 64}},
            "anterior": {"generacion": {"sha256Manifiesto": self.a}, "artefacto": {"sha256Artefacto": "e" * 64}},
            "catalogoPorGeneracion": {self.v: self.c, self.a: "f" * 64},
            "pinesDeTrabajos": ["entradas/v1/abierta"],
        }
        self.ret1 = f"retorno/v1/catalogos/{self.c}.json"
        self.ret2 = f"retorno/v2/catalogos/{self.c}.json"
        self.ctrl = {
            self.ret1: {"version": 1, "base": self.c, "guardadoEn": "2026-01-19T12:00:00Z"},
            self.ret2: {"version": 2, "base": self.c, "guardadoEn": "2026-01-20T08:00:00Z"},
        }
        self.marcas = {
            "trabajos/recibo": {},
            "diarios/d": {},
            "agrupaciones/v1/entradas/h": {},
            "entradas/v1/abierta": {},
        }

    def lote(self, base: str, dias: int) -> str:
        """Añade un control diario del catálogo indicado.

        Returns:
            Clave nativa que el ciclo buscaría al reanudar.
        """
        dia = (AHORA - timedelta(days=dias)).date().isoformat()
        k = f"entradas/v1/bases/{base}/{dia}.json"
        self.ctrl[k] = {"base": {"sha256Manifiesto": base}, "dia": dia}
        return k

    def test_selectores_por_base_y_ventana_y_traza(self) -> None:
        """El lector protege los cuatro últimos lotes compatibles y el punto de retorno al volver atrás."""
        elegidas = {self.lote(self.v, d) for d in (0, 1, 2, 3)} | {self.lote(self.a, 2), self.ret2}
        self.lote(self.v, 4)
        self.lote(self.a, 8)
        self.lote("0" * 64, 1)
        usos = seleccionar(self.p, self.ctrl, self.marcas | dict.fromkeys(self.ctrl, {}), AHORA)
        self.assertEqual(set(usos["reanudables"]), elegidas)
        self.assertEqual(set(usos["traza"]), {"trabajos/recibo", "diarios/d"})
        self.assertEqual(usos["enCurso"], ["entradas/v1/abierta"])
        self.assertEqual(usos["base"], [f"generaciones/{self.v}.json"])

    def test_v2_caducado_no_resucita_v1(self) -> None:
        """Si existe el control nuevo caducado, el lector del producto tampoco buscará su antecesor."""
        self.ctrl[self.ret2]["guardadoEn"] = "2025-12-01T10:00:00Z"
        self.assertEqual(
            seleccionar(self.p, self.ctrl, self.marcas | dict.fromkeys(self.ctrl, {}), AHORA)["reanudables"], []
        )
        del self.ctrl[self.ret2]
        self.assertEqual(
            seleccionar(self.p, self.ctrl, self.marcas | dict.fromkeys(self.ctrl, {}), AHORA)["reanudables"],
            [self.ret1],
        )

    def test_familia_nueva_o_puntero_incoherente(self) -> None:
        """Una familia desconocida o un puntero diario incoherente obliga a revisar el grafo."""
        with self.assertRaisesRegex(ValueError, "desconocida"):
            seleccionar(self.p, self.ctrl, {"futuro/algo": {}}, AHORA)
        k = self.lote(self.v, 0)
        self.ctrl[k]["dia"] = "2020-01-01"
        with self.assertRaisesRegex(ValueError, "discrepa"):
            seleccionar(self.p, self.ctrl, self.marcas | dict.fromkeys(self.ctrl, {}), AHORA)
