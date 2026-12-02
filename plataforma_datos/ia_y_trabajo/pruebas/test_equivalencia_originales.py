"""Admisión conservadora de cambios de representación de los mismos originales estadísticos."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from plataforma_datos.comun import red
from plataforma_datos.comun.entrada_salida import sha256_bytes
from plataforma_datos.comun.nucleo import Descarga, OriginalCambiado, ReglaDeCambio
from plataforma_datos.ia_y_trabajo.fuentes.tic_llars.presentacion import pagina_equivalente
from plataforma_datos.ia_y_trabajo.fuentes.tich.tablas_publicadas import errores_equivalentes

CSV_3 = """Comunidades y Ciudades Autónomas;Principales usos de TIC;Total
Total nacional;Uso A;0,2
Castilla-La Mancha;Uso A;2,4
Ceuta y Melilla;Uso B;4,95
""".encode()

CSV_4 = """Total Nacional;Comunidades y Ciudades Autónomas;Principales usos de TIC;Total
Total Nacional;;Uso A;0,20
Total Nacional;08 Castilla - La Mancha;Uso A;2,40
Ceuta y Melilla;;Uso B;4,95
""".encode()

PAGINA = (
    b'<header class="es"><nav><ul><li><a href="/datos">Datos</a></li></ul></nav></header>'
    b"<main><h1>Encuesta 2025</h1><table><caption>Base (%)</caption><tr><td>12</td></tr></table>"
    b"<p>Nota metodologica</p></main>"
    b'<footer id="Peu" role="contentinfo" class="eines"><time>30/01/2026</time>'
    b'<ul id="xarxes"><li><a href="/x">X</a></li></ul></footer>'
)


class EquivalenciaDeOriginales(unittest.TestCase):
    """Verifica los límites de las dos equivalencias de originales estadísticos."""

    def test_ine_acepta_solo_representacion_conocida(self) -> None:
        """Compara regiones, preguntas y todos los decimales, incluida la fila de Ceuta y Melilla."""
        self.assertTrue(errores_equivalentes(CSV_3, CSV_4))
        for cambio in (
            CSV_4.replace(b"4,95", b"4,95000000000000001"),
            CSV_4.replace(b"08 Castilla", b"09 Castilla"),
            CSV_4.replace(b"Uso B", b"Uso C"),
            CSV_4.replace(b"Total\n", b"Total (%)\n"),
            CSV_4.replace(b"4,95", b".."),
            CSV_4 + CSV_4.splitlines()[-1] + b"\n",
            CSV_4.replace(b"Ceuta y Melilla;;Uso B;4,95\n", b""),
        ):
            with self.subTest(cambio=cambio):
                self.assertFalse(errores_equivalentes(CSV_3, cambio))

    def test_idescat_conserva_datos_poblacion_unidades_notas_y_fecha(self) -> None:
        """El menú y las redes pueden cambiar; cada byte de la estadística y su procedencia cuenta."""
        nueva = PAGINA.replace(b'"/datos"', b'"/nuevos-datos"').replace(b'"/x"', b'"/red"')
        self.assertTrue(pagina_equivalente(PAGINA, nueva))
        for antes, despues in (
            (b"2025", b"2026"),
            (b"12", b"13"),
            (b"Base (%)", b"Base (personas)"),
            (b"Nota metodologica", b"Fe de erratas"),
            (b"30/01", b"31/01"),
            (b"<main>", b"<main><main>"),
            (b"<nav>", b"<nav><table></table>"),
            (b'<ul id="xarxes">', b'<ul id="otro">'),
        ):
            with self.subTest(antes=antes):
                self.assertFalse(pagina_equivalente(PAGINA, nueva.replace(antes, despues)))

    def test_el_escritor_conserva_el_original_y_rechaza_un_valor_distinto(self) -> None:
        """Los lectores que conservan la representación anterior siguen haciéndolo."""
        with TemporaryDirectory() as carpeta:
            destino = Path(carpeta) / "ine-82907.csv"
            destino.write_bytes(CSV_3)
            regla = ReglaDeCambio(errores_equivalentes, None, False)
            for datos in (CSV_4, CSV_4.replace(b"2,40", b"2,41")):
                descarga = Descarga(datos, "https://fuente.test/82907.csv", "text/csv")
                if datos == CSV_4:
                    self.assertEqual(red.conservar_o_sustituir(destino, descarga, regla), CSV_3)
                else:
                    with self.assertRaises(OriginalCambiado):
                        red.conservar_o_sustituir(destino, descarga, regla)
                self.assertEqual(destino.read_bytes(), CSV_3)

    def test_recibo_exacto_solo_con_base_acreditada_y_equivalencia_completa(self) -> None:
        """La política de recibo exacto exige que el original coincida con su huella registrada."""
        with TemporaryDirectory() as carpeta:
            destino = Path(carpeta) / "ine-82907.csv"
            descarga = Descarga(CSV_4, "https://fuente.test/82907.csv", "text/csv")
            for huella in (None, sha256_bytes(b"otro")):
                destino.write_bytes(CSV_3)
                with self.assertRaises(OriginalCambiado):
                    red.conservar_o_sustituir(
                        destino, descarga, ReglaDeCambio(errores_equivalentes, huella, False, True)
                    )
                self.assertEqual(destino.read_bytes(), CSV_3)
            destino.write_bytes(CSV_4)
            regla = ReglaDeCambio(errores_equivalentes, sha256_bytes(CSV_3), False, True)
            with self.assertRaises(OriginalCambiado):
                red.conservar_o_sustituir(destino, descarga, regla)
            self.assertEqual(destino.read_bytes(), CSV_4)
            destino.write_bytes(CSV_3)
            self.assertEqual(red.conservar_o_sustituir(destino, descarga, regla), CSV_4)
            self.assertEqual(destino.read_bytes(), CSV_4)
