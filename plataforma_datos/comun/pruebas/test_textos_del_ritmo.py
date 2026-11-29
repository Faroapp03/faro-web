"""Ningún texto de una fuente promete una pausa fija por dominio.

El ritmo de las consultas es por servidor y lo fija el transporte común (`comun/ritmo_adaptativo.py`): parte de una
pausa, baja mientras el servidor responde bien y sube cuando pide ir más despacio. Los descriptores (`fuente.json`),
sus README generados, sus contratos y los comentarios de cada fuente remiten a ese ritmo en lugar de repetir una
cifra, para que cambiar el mínimo no deje textos falsos.
"""

import re
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[3]
DATOS = RAIZ / "plataforma_datos"
RITMO = "plataforma_datos/comun/ritmo_adaptativo.py"
# «dos segundos por dominio», «2 s por dominio», «2 s entre consultas al mismo dominio» y sus variantes.
PAUSA_FIJA = re.compile(r"(?<![\d,.])(?:dos|2)\s*(?:s|segundos)\b[^.;:()\n]{0,60}\bdominio", re.IGNORECASE)
AJENAS = frozenset({"pruebas", "__pycache__"})
# Las fuentes de Cursos cuyo descriptor describe su transporte: remiten al ritmo por servidor.
CON_TRANSPORTE_DESCRITO = ("barcelonactiva", "cibervoluntarios", "claude_academy", "enlaces", "fundae", "hp_life")
# Fuentes cuyo descriptor conserva la frase antigua, con su motivo. Una entrada que ya no hace falta falla la prueba.
PENDIENTES = {
    "biblioteca/fuentes/enlaces_lecturas": (
        "su fuente.json entra en la firma de su admisión (lector.firmas_en): cambiarlo obliga a preparar y validar "
        "de nuevo la fuente antes de exportarla"
    ),
}


def _textos(casa: Path) -> list[Path]:
    """Los textos propios de una fuente: su descriptor, sus documentos y su código, sin sus pruebas ni sus datos.

    Returns:
        Las rutas, en orden.
    """
    candidatos = [casa / "fuente.json", *casa.rglob("*.md"), *casa.rglob("*.py")]
    return sorted(r for r in candidatos if r.is_file() and not AJENAS & set(r.relative_to(casa).parts))


def promesas_de_pausa_fija(casa: Path) -> list[str]:
    """Dónde promete una fuente una pausa fija por dominio.

    Returns:
        Cada archivo y línea, relativos a la raíz del producto.
    """
    halladas = []
    for ruta in _textos(casa):
        for numero, linea in enumerate(ruta.read_text(encoding="utf-8").splitlines(), 1):
            if PAUSA_FIJA.search(linea):
                halladas.append(f"{ruta.relative_to(RAIZ).as_posix()}:{numero}")
    return halladas


def _casas() -> list[Path]:
    return sorted(casa for casa in DATOS.glob("*/fuentes/*") if casa.is_dir() and casa.name not in AJENAS)


class TextosDelRitmo(unittest.TestCase):
    """Lo que dicen de su ritmo los descriptores, los README, los contratos y los comentarios de las fuentes."""

    def test_la_expresion_reconoce_las_frases_antiguas_y_no_las_que_remiten_al_ritmo(self) -> None:
        """Las frases que había se reconocen; un plazo por consulta o la remisión al ritmo, no."""
        for antigua in (
            "serie y al menos dos segundos por dominio.",
            "transporte central, al menos dos segundos por dominio: cada día",
            "al menos 2 s entre consultas al mismo dominio y 30 s de plazo",
            "serial y al menos 2 s por dominio incluidas redirecciones.",
            "pausa de dos segundos por dominio, plazo y tope de bytes",
        ):
            with self.subTest(antigua=antigua):
                self.assertIsNotNone(PAUSA_FIJA.search(antigua))
        for vigente in (
            f"en serie y al ritmo por servidor del transporte común ({RITMO}), que espera más cuando el servidor pide "
            "ir más despacio.",
            "consultas en serie y 30 s de plazo por consulta; un dominio frenado se salta.",
            "A 12 s por dominio no se llega nunca.",
        ):
            with self.subTest(vigente=vigente):
                self.assertIsNone(PAUSA_FIJA.search(vigente))

    def test_ninguna_fuente_promete_una_pausa_fija_por_dominio(self) -> None:
        """Ni el descriptor, ni el README, ni el contrato, ni un comentario del código de ninguna fuente."""
        casas = [casa for casa in _casas() if casa.relative_to(DATOS).as_posix() not in PENDIENTES]
        self.assertGreater(len(casas), len(CON_TRANSPORTE_DESCRITO))
        promesas = [promesa for casa in casas for promesa in promesas_de_pausa_fija(casa)]
        self.assertEqual(promesas, [], "Estos textos repiten una pausa fija; remítelos al ritmo por servidor")

    def test_los_descriptores_remiten_al_modulo_del_ritmo_y_el_modulo_existe(self) -> None:
        """La regla y su cifra mínima viven en un solo módulo; los descriptores lo nombran por su ruta."""
        self.assertTrue((RAIZ / RITMO).is_file())
        for fuente in CON_TRANSPORTE_DESCRITO:
            with self.subTest(fuente=fuente):
                casa = DATOS / "cursos" / "fuentes" / fuente
                for nombre in ("fuente.json", "README.md"):
                    self.assertIn(RITMO, (casa / nombre).read_text(encoding="utf-8"), nombre)

    def test_cada_fuente_pendiente_sigue_necesitando_su_excepcion(self) -> None:
        """Una fuente de la lista de pendientes que ya no promete la pausa fija tiene que salir de la lista."""
        for relativa, motivo in PENDIENTES.items():
            with self.subTest(fuente=relativa):
                self.assertTrue(motivo.strip())
                self.assertTrue((DATOS / relativa).is_dir(), "la fuente pendiente ya no existe")
                self.assertNotEqual(promesas_de_pausa_fija(DATOS / relativa), [], "retira la excepción")


if __name__ == "__main__":
    unittest.main()
