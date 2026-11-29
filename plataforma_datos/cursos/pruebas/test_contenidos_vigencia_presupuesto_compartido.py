"""El presupuesto de un nodo sin variables se comprueba una vez aunque lo compartan muchos eventos.

La auditoría descodifica cientos de miles de observaciones que comparten nodos de contenido (textos, soportes,
estructuras). El presupuesto de cada nodo, su tamaño, su número de valores y su altura, depende solo de su contenido
inmutable si su subárbol no usa variables del evento; antes se recalculaba en cada descodificación.
"""

import sqlite3
import unittest
from unittest.mock import patch

from plataforma_datos.cursos import contenidos_vigencia as contenidos


class PresupuestoCompartidoPruebas(unittest.TestCase):
    """Mismos resultados y mismas cotas, con cada nodo sin variables medido una sola vez."""

    def setUp(self) -> None:
        """Almacén físico en memoria con dos eventos que comparten un subárbol sin variables."""
        self.conexion = sqlite3.connect(":memory:")
        self.addCleanup(self.conexion.close)
        self.conexion.executescript(contenidos.ESQUEMA)
        estable = {"texto": "Contenido estable " * 50, "temas": ["ia", "datos"], "plazas": {"total": 20}}
        self.eventos = [
            {"id": identidad, "fecha": fecha, "ficha": estable}
            for identidad, fecha in (("consulta-1", "2026-10-23T10:00:00Z"), ("consulta-2", "2026-10-24T10:00:00Z"))
        ]
        self.codificados = [
            contenidos.codificar(self.conexion, evento, identidades={evento["id"]}) for evento in self.eventos
        ]

    def descodificar(self, compartidos: dict | None) -> tuple[list, int]:
        """Descodifica los dos eventos contando cuántos objetos se miden.

        Returns:
            Los eventos reconstruidos y el número de mediciones de objetos.
        """
        medir = contenidos._Decodificador.presupuesto_objeto
        with patch.object(contenidos._Decodificador, "presupuesto_objeto", autospec=True, side_effect=medir) as m:
            salida = [contenidos.decodificar(self.conexion, c, compartidos=compartidos) for c in self.codificados]
        return salida, m.call_count

    def test_el_subarbol_sin_variables_se_mide_una_vez_y_el_resultado_no_cambia(self) -> None:
        """Con la memoria compartida se mide menos y se reconstruye exactamente lo mismo."""
        sin_memoria, mediciones_sin = self.descodificar(None)
        con_memoria, mediciones_con = self.descodificar({})
        self.assertEqual(con_memoria, self.eventos)
        self.assertEqual(sin_memoria, con_memoria)
        self.assertLess(mediciones_con, mediciones_sin)

    def test_un_subarbol_con_variables_no_se_comparte(self) -> None:
        """La raíz usa la identidad y la fecha del evento: su presupuesto nunca pasa a la memoria compartida."""
        compartidos: dict = {}
        self.descodificar(compartidos)
        raices = {(self.conexion, c["raiz"][1]) for c in self.codificados}
        self.assertTrue(compartidos)
        self.assertFalse(raices & compartidos.keys())

    def test_la_memoria_no_cruza_conexiones(self) -> None:
        """La clave es (conexión, nodo): el mismo identificador en otra base no reutiliza el presupuesto."""
        compartidos: dict = {}
        self.descodificar(compartidos)
        self.assertTrue(all(conexion is self.conexion for conexion, _ in compartidos))

    def test_las_cotas_siguen_aplicandose_con_la_memoria_compartida(self) -> None:
        """Un contenido que excede la cota lógica se rechaza igual con o sin memoria compartida."""
        for compartidos in (None, {}):
            with (
                self.subTest(compartida=compartidos is not None),
                patch.object(contenidos, "MAX_VALORES_LOGICOS", 3),
                self.assertRaises(contenidos.ErrorContenido),
            ):
                contenidos.decodificar(self.conexion, self.codificados[0], compartidos=compartidos)


class VariablesYProfundidadPruebas(unittest.TestCase):
    """Lo que depende del evento no se comparte y las cotas valen en cada descodificación."""

    def setUp(self) -> None:
        """Almacén físico en memoria."""
        self.conexion = sqlite3.connect(":memory:")
        self.addCleanup(self.conexion.close)
        self.conexion.executescript(contenidos.ESQUEMA)

    def codificar(self, evento: dict, identidades: frozenset[str] = frozenset()) -> dict:
        """Codifica un evento en el almacén de la prueba.

        Returns:
            Su envoltorio físico.
        """
        return contenidos.codificar(self.conexion, evento, identidades=set(identidades))

    def comprobar_cota_por_evento(self, primero: dict, segundo: dict, identidades: frozenset[str]) -> None:
        """Con la cota justo por debajo del segundo evento, el primero pasa y el segundo no, con o sin memoria."""
        codificados = [self.codificar(e, identidades) for e in (primero, segundo)]
        cota = len(contenidos._json(segundo)) - 1
        self.assertLessEqual(len(contenidos._json(primero)), cota)
        for compartidos in (None, {}):
            with self.subTest(compartida=compartidos is not None), patch.object(contenidos, "MAX_BYTES_LOGICOS", cota):
                self.assertEqual(
                    contenidos.decodificar(self.conexion, codificados[0], compartidos=compartidos), primero
                )
                with self.assertRaises(contenidos.ErrorContenido):
                    contenidos.decodificar(self.conexion, codificados[1], compartidos=compartidos)

    def test_un_nodo_con_variables_ya_medido_marca_tambien_a_quien_lo_reutiliza(self) -> None:
        """«b» reutiliza el subárbol con la fecha ya medido bajo «a»: «b» tampoco se comparte entre eventos."""

        def evento(fecha: str) -> dict:
            return {"a": {"cuando": fecha}, "b": {"z": {"cuando": fecha}}}

        self.comprobar_cota_por_evento(
            evento("2026-10-23T10:00:00Z"), evento("2026-10-23T10:00:00.123456Z"), frozenset()
        )

    def test_una_variable_como_clave_de_objeto_no_se_comparte(self) -> None:
        """Una identidad usada como clave hace al objeto propio del evento."""

        def evento(identidad: str) -> dict:
            return {"a": {identidad: "ficha"}, "b": {"z": {identidad: "ficha"}}}

        self.comprobar_cota_por_evento(
            evento("consulta-1"), evento("consulta-larga-2"), frozenset({"consulta-1", "consulta-larga-2"})
        )

    def test_un_subarbol_compartido_mas_profundo_en_otro_evento_respeta_la_profundidad(self) -> None:
        """El mismo subárbol sin variables, medido a poca profundidad, se rechaza donde queda demasiado hondo."""
        hondo = {"n": {"n": {"n": {"n": "fin"}}}}
        cerca, lejos = self.codificar({"d": hondo}), self.codificar({"w": {"w": {"w": {"d": hondo}}}})
        for compartidos in (None, {}):
            with self.subTest(compartida=compartidos is not None), patch.object(contenidos, "MAX_PROFUNDIDAD", 6):
                self.assertEqual(contenidos.decodificar(self.conexion, cerca, compartidos=compartidos), {"d": hondo})
                with self.assertRaises(contenidos.ErrorContenido):
                    contenidos.decodificar(self.conexion, lejos, compartidos=compartidos)


if __name__ == "__main__":
    unittest.main()
