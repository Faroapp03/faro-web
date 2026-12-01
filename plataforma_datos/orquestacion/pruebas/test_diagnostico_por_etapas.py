"""Fallas independientes, reanudación selectiva y corte inmediato ante integridad dudosa."""

import json
import tempfile
import unittest
from collections import Counter
from pathlib import Path

from plataforma_datos.comun.nucleo import HuellaIncorrecta
from plataforma_datos.orquestacion.diagnostico_por_etapas import Etapa, FalloDeEtapa, ejecutar

CONTEXTO = {"dia": "2026-12-01", "revisionCodigo": "a" * 40}


class Diagnostico(unittest.TestCase):
    """El diagnóstico solo dispone de controles privados; ninguna operación publica."""

    def test_tres_errores_y_repeticion_selectiva(self) -> None:
        """Reproduce tres fallos y revalida exactamente el que cambió y su descendiente."""
        with tempfile.TemporaryDirectory() as nombre:
            destino = Path(nombre)
            entradas = {"a": "mala", "b": "mala", "c": "mala", "d": "buena", "e": "buena"}
            llamadas: Counter[str] = Counter()

            def etapa(clave: str, *dependencias: str) -> Etapa:
                def comprobar() -> None:
                    llamadas[clave] += 1
                    if entradas[clave] == "mala":
                        raise FalloDeEtapa("fuente-no-admitida")

                return Etapa(clave, dependencias, lambda: {"dato": entradas[clave]}, comprobar)

            etapas = (etapa("a"), etapa("b"), etapa("c"), etapa("d", "a"), etapa("e"))
            primero = ejecutar(etapas, destino, CONTEXTO)
            self.assertEqual(primero["estado"], "con-errores")
            self.assertEqual([k for k, s in primero["etapas"].items() if s["estado"] == "fallida"], ["a", "b", "c"])
            self.assertEqual(primero["etapas"]["d"]["por"], ["a"])
            self.assertEqual(llamadas, Counter("abce"))
            entradas["a"] = "buena"
            segundo = ejecutar(etapas, destino, CONTEXTO)
            self.assertEqual(llamadas, Counter("aabced"))
            self.assertTrue(segundo["etapas"]["b"]["reutilizada"])
            self.assertEqual(segundo["etapas"]["e"]["estado"], "reutilizada")
            self.assertTrue(segundo["terminado"])
            self.assertEqual(json.loads((destino / "informe.json").read_bytes()), segundo)

    def test_integridad_y_cache_alterado(self) -> None:
        """Una huella incorrecta y un punto alterado detienen incluso ramas independientes."""
        with tempfile.TemporaryDirectory() as nombre:
            destino = Path(nombre)
            bien = Etapa("bien", (), lambda: {"dato": "a"}, lambda: None)

            def alterada() -> None:
                raise HuellaIncorrecta("archivo-alterado")

            veneno = Etapa("huella", (), lambda: {"dato": "b"}, alterada)
            final = Etapa("final", (), lambda: {}, lambda: self.fail("Se ejecutó tras un fallo de integridad"))
            self.assertEqual(ejecutar([bien, veneno, final], destino, CONTEXTO)["estado"], "integridad")
            punto = next(destino.glob("etapa-*.json"))
            punto.write_text("{}")
            self.assertEqual(ejecutar([bien, final], destino, CONTEXTO)["estado"], "integridad")
