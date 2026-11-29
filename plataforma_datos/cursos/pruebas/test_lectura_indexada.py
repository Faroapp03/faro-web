"""Comprueba la lectura de cada archivo por contenido y el cierre de sus carpetas."""

import errno
import fcntl
import hashlib
import os
import resource
import tempfile
import unittest
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch

from plataforma_datos.cursos import trozos_catalogo as trozos

LIMITE_UNIX = 24


def _descriptores_abiertos() -> set[int]:
    resultado = set()
    for descriptor in range(LIMITE_UNIX):
        try:
            fcntl.fcntl(descriptor, fcntl.F_GETFD)
        except OSError as error:
            if error.errno != errno.EBADF:
                raise
        else:
            resultado.add(descriptor)
    return resultado


class LecturaIndexada(unittest.TestCase):
    """Cuerpos, límites y cambios de rutas durante una lectura indexada."""

    def setUp(self) -> None:
        """Crea una captura cuyo contenido comparte el prefijo de un manifiesto."""
        temporal = tempfile.TemporaryDirectory()
        self.addCleanup(temporal.cleanup)
        self.raiz = Path(temporal.name).resolve()
        self.carpeta = self.raiz / "evidencias"
        self.carpeta.mkdir()
        self.ruta = self.carpeta / "captura"
        self.datos = trozos.MAGIA + b"texto original con prefijo del formato"
        self.ruta.write_bytes(self.datos)
        self.sha = hashlib.sha256(self.datos).hexdigest()

    def _comprobar(self, abrir: trozos.AbrirCarpeta, *, restante: int = 512) -> tuple[tuple[int, int], int, int]:
        return trozos.comprobar_indexada(self.ruta, self.sha, {}, limite=512, restante=restante, abrir=abrir)

    def test_cuerpo_crudo_con_magia_y_sin_memoria_positiva(self) -> None:
        """La misma ruta y mtime no eximen de cotejar los bytes en una segunda lectura."""
        dato = self.ruta.stat()
        with trozos.carpetas_de_la_pasada() as abrir:
            _, logicos, fisicos = self._comprobar(abrir)
            self.assertEqual((logicos, fisicos), (len(self.datos), len(self.datos)))
            self.ruta.write_bytes(b"X" * len(self.datos))
            os.utime(self.ruta, ns=(dato.st_atime_ns, dato.st_mtime_ns))
            with self.assertRaisesRegex(trozos.ErrorTrozos, "alterado"):
                self._comprobar(abrir)

    def test_presupuesto_alias_y_tipo(self) -> None:
        """Rechaza límites bajos y alias en la hoja incluso compartiendo la carpeta."""
        with trozos.carpetas_de_la_pasada() as abrir:
            with self.assertRaisesRegex(trozos.ErrorTrozos, "límite"):
                self._comprobar(abrir, restante=len(self.datos) - 1)
            alias = self.carpeta / "otro"
            alias.hardlink_to(self.ruta)
            with self.assertRaisesRegex(trozos.ErrorTrozos, "alias"):
                self._comprobar(abrir)
            self.ruta.unlink()
            self.ruta.symlink_to(alias)
            with self.assertRaisesRegex(trozos.ErrorTrozos, "enlace"):
                self._comprobar(abrir)

    def test_ancestro_sustituido_despues_del_primer_archivo(self) -> None:
        """La ruta se comprueba de nuevo al cerrar el índice."""
        with self.assertRaisesRegex(trozos.ErrorTrozos, "enlace"), trozos.carpetas_de_la_pasada() as abrir:
            self._comprobar(abrir)
            movida = self.raiz / "movida"
            self.carpeta.rename(movida)
            self.carpeta.symlink_to(movida, target_is_directory=True)

    def test_cupo_comprueba_tambien_la_carpeta_no_retenida(self) -> None:
        """Una carpeta fuera del cupo conserva su propia comprobación de cierre."""
        with patch.object(trozos, "MAX_CARPETAS_FIJADAS", 1), trozos.carpetas_de_la_pasada() as abrir:
            self._comprobar(abrir)
            carpeta = self.raiz / "segunda"
            carpeta.mkdir()
            with self.assertRaisesRegex(trozos.ErrorTrozos, "reemplazada"), abrir(carpeta):
                carpeta.rename(self.raiz / "anterior")
                carpeta.mkdir()

    def test_lectura_grande_por_bloques_y_limite(self) -> None:
        """Coteja bytes y tamaño en la rama que lee el cuerpo por bloques."""
        with (
            patch.object(trozos, "MAX_MANIFIESTO", 8),
            patch.object(trozos, "TAMANO_BLOQUE", 4),
            trozos.carpetas_de_la_pasada() as abrir,
        ):
            self.assertEqual(self._comprobar(abrir)[1:], (len(self.datos), len(self.datos)))
            with self.assertRaisesRegex(trozos.ErrorTrozos, "límite"):
                self._comprobar(abrir, restante=len(self.datos) - 1)

    def test_manifiesto_comparte_trozo_y_detecta_otro_contenido(self) -> None:
        """Un trozo repetido consume bytes físicos solo una vez y se vuelve a leer en cada nueva pasada."""
        original = self.datos + self.datos
        sha = hashlib.sha256(original).hexdigest()
        partes = ((self.sha, len(self.datos)),) * 2
        manifiesto = trozos.Manifiesto(sha256=sha, bytes=len(original), trozos=partes)
        archivo = trozos._bytes_manifiesto(manifiesto)
        self.ruta.write_bytes(archivo)
        trozo = trozos.ruta_trozo(self.ruta, self.sha)
        trozo.parent.mkdir()
        trozo.write_bytes(self.datos)
        limite = len(archivo) + len(self.datos)
        with trozos.carpetas_de_la_pasada() as abrir:
            resultado = trozos.comprobar_indexada(
                self.ruta, sha, {}, limite=len(original), restante=limite, abrir=abrir
            )
            self.assertEqual(resultado[1:], (len(original), limite))
        trozo.write_bytes(b"X" * len(self.datos))
        with trozos.carpetas_de_la_pasada() as abrir, self.assertRaisesRegex(trozos.ErrorTrozos, "alterado"):
            trozos.comprobar_indexada(self.ruta, sha, {}, limite=len(original), restante=limite, abrir=abrir)

    def test_sustitucion_de_hoja_durante_lectura(self) -> None:
        """Descarta la hoja reemplazada aunque el contenido de la nueva sea igual."""
        sha256 = hashlib.sha256

        def reemplazar(datos: bytes) -> object:
            self.ruta.rename(self.carpeta / "anterior")
            self.ruta.write_bytes(datos)
            return sha256(datos)

        with (
            trozos.carpetas_de_la_pasada() as abrir,
            patch.object(trozos.hashlib, "sha256", side_effect=reemplazar),
            self.assertRaisesRegex(trozos.ErrorTrozos, "reemplazada|alterada"),
        ):
            self._comprobar(abrir)

    def test_descriptores_acotados_y_cerrados_tras_exito_y_excepcion(self) -> None:
        """Cuarenta carpetas bajo límite Unix de 24 descriptores dejan intacta la tabla del proceso."""
        anterior, duro = resource.getrlimit(resource.RLIMIT_NOFILE)
        if anterior != resource.RLIM_INFINITY and anterior < LIMITE_UNIX:
            self.skipTest("El límite inicial ya es inferior al supuesto de esta prueba")
        resource.setrlimit(resource.RLIMIT_NOFILE, (LIMITE_UNIX, duro))
        self.addCleanup(resource.setrlimit, resource.RLIMIT_NOFILE, (anterior, duro))
        iniciales = _descriptores_abiertos()
        carpetas = [self.raiz / str(i) for i in range(40)]
        for carpeta in carpetas:
            carpeta.mkdir()
        for interrumpir in (False, True):
            with (
                self.assertRaises(ValueError) if interrumpir else nullcontext(),
                trozos.carpetas_de_la_pasada() as abrir,
            ):
                for carpeta in carpetas:
                    with abrir(carpeta):
                        self.assertLessEqual(len(_descriptores_abiertos() - iniciales), 7)
                if interrumpir:
                    int("interrupción del lector")
            self.assertEqual(_descriptores_abiertos(), iniciales)
