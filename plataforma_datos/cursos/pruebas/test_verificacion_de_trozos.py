"""La verificación de los trozos compartidos comprueba sus bytes, referencias y límites en cada admisión."""

import hashlib
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from plataforma_datos.cursos import trozos_catalogo as trozos


class VerificacionTrozosPruebas(unittest.TestCase):
    """Un cuerpo con una pieza repetida y un almacén privado en una ruta sin enlaces."""

    def setUp(self) -> None:
        """Crea una pieza cuya identidad conoce la prueba antes de escribirla."""
        carpeta = tempfile.TemporaryDirectory()
        self.addCleanup(carpeta.cleanup)
        self.raiz = Path(carpeta.name).resolve()
        self.cuerpo = self.raiz / "evidencias" / "ciber" / "captura.body"
        self.datos = b"Contenido de archivo original"
        sha = hashlib.sha256(self.datos).hexdigest()
        self.pieza = trozos.ruta_trozo(self.cuerpo, sha)
        self.pieza.parent.mkdir(parents=True)
        self.pieza.write_bytes(self.datos)
        self.manifiesto = trozos.Manifiesto(
            sha256=hashlib.sha256(self.datos * 2).hexdigest(),
            bytes=2 * len(self.datos),
            trozos=((sha, len(self.datos)),) * 2,
        )
        self.vistos = {}

    def comprobar(self, restante: int) -> int:
        """Comprueba y descuenta el número real de bytes nuevos.

        Returns:
            El número de bytes físicos leídos.
        """
        return trozos.comprobar_almacenado(self.cuerpo, self.manifiesto, self.vistos, restante=restante)

    def test_presupuesto_fisico_y_lectura_real_en_la_siguiente_admision(self) -> None:
        """Una pieza compartida cuenta una vez; la siguiente admisión calcula su SHA aunque tamaño y mtime coincidan."""
        with self.assertRaisesRegex(trozos.ErrorTrozos, "límite"):
            self.comprobar(len(self.datos) - 1)
        self.assertFalse(self.vistos)
        self.assertEqual(self.comprobar(len(self.datos)), len(self.datos))
        self.assertEqual(self.comprobar(0), 0)
        inicial = self.pieza.stat()
        self.pieza.write_bytes(b"x" * len(self.datos))
        os.utime(self.pieza, ns=(inicial.st_atime_ns, inicial.st_mtime_ns))
        with self.assertRaisesRegex(trozos.ErrorTrozos, "cambió"):
            self.comprobar(0)
        self.vistos.clear()
        with self.assertRaisesRegex(trozos.ErrorTrozos, "alterado"):
            self.comprobar(len(self.datos))

    def test_rechaza_trozo_ya_visto_con_alias_duro_simbolico_o_ausente(self) -> None:
        """Una referencia repetida también tiene que nombrar la pieza regular y sin alias que se leyó."""
        self.comprobar(len(self.datos))
        otro = self.raiz / "otro"
        otro.hardlink_to(self.pieza)
        with self.assertRaisesRegex(trozos.ErrorTrozos, "alias"):
            self.comprobar(0)
        self.pieza.unlink()
        self.pieza.symlink_to(otro)
        with self.assertRaisesRegex(trozos.ErrorTrozos, "enlace"):
            self.comprobar(0)
        self.pieza.unlink()
        with self.assertRaisesRegex(trozos.ErrorTrozos, "ausente"):
            self.comprobar(0)

    def test_si_se_reemplaza_por_enlace_un_ancestro_tras_la_lectura_falla(self) -> None:
        """Los descriptores fijan los bytes leídos y la comprobación final detecta una ruta sustituida."""
        leer = trozos._comprobar_cuerpo_trozo
        padre = self.cuerpo.parents[1]
        movida = self.raiz / "directorio-movido"

        def sustituir(*args: object) -> None:
            leer(*args)
            padre.rename(movida)
            padre.symlink_to(movida, target_is_directory=True)

        with (
            patch.object(trozos, "_comprobar_cuerpo_trozo", side_effect=sustituir),
            self.assertRaisesRegex(trozos.ErrorTrozos, "enlace"),
        ):
            self.comprobar(len(self.datos))


if __name__ == "__main__":
    unittest.main()
