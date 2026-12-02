"""Pruebas del transporte privado de Calidad, con un secreto de ejemplo y sin red."""

import base64
import gzip
import hashlib
import json
import os
import shlex
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from plataforma_datos.ia_y_trabajo.fuentes.cambra import tabla_calidad as ci
from plataforma_datos.ia_y_trabajo.fuentes.cambra.tabla_privada import MANIFIESTO, ORIGEN, RUTA

EJEMPLO = b'{"dato": "privado de prueba"}'
SECRETO = base64.b64encode(gzip.compress(EJEMPLO, mtime=0)).decode()
HUELLA = hashlib.sha256(EJEMPLO).hexdigest()


class PruebaCalidadPrivada(unittest.TestCase):
    """Contrato de la copia efímera que recibe la batería de publicación."""

    def setUp(self) -> None:
        """Prepara un manifiesto con un único origen y bytes ficticios."""
        self.temporal = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporal.cleanup)
        self.raiz = Path(self.temporal.name)
        (self.raiz / RUTA.parent).mkdir()
        (self.raiz / MANIFIESTO).write_text(json.dumps({"exposicion-cambra.json": {"origenes": {ORIGEN: HUELLA}}}))

    def test_nombre_seleccionado_y_lectura_exacta(self) -> None:
        """El secreto seleccionado parte de la misma huella que comprobará la instalación."""
        self.assertEqual(ci.nombre(self.raiz), ci.PREFIJO + HUELLA.upper())
        self.assertEqual(ci.contenido(SECRETO, HUELLA), EJEMPLO)

    def test_identidad_y_formato_cerrados(self) -> None:
        """Rechaza contenido ajeno, incompleto, concatenado o fuera de las cotas."""
        comprimido = base64.b64decode(SECRETO)
        for entrada in (
            "",
            "!",
            "z" * 48001,
            *(
                base64.b64encode(x).decode()
                for x in (
                    comprimido[:-2],
                    comprimido + b"x",
                    comprimido * 2,
                    gzip.compress(b"x" * (ci.MAX_BYTES + 1)),
                )
            ),
        ):
            with self.subTest(tamano=len(entrada)), self.assertRaises((ValueError, ci.zlib.error)):
                ci.contenido(entrada, HUELLA)
        with self.assertRaises(ValueError):
            ci.contenido(SECRETO, "0" * 64)

    def test_privacidad_y_limpieza_tras_excepcion(self) -> None:
        """Comprueba permisos y retirada de la copia tras una interrupción.

        Raises:
            RuntimeError: Se simula una interrupción y la prueba la captura.
        """
        with self.assertRaisesRegex(RuntimeError, "^interrumpida$"), ci.copia_temporal(self.raiz, EJEMPLO):
            self.assertEqual((self.raiz / RUTA).read_bytes(), EJEMPLO)
            self.assertEqual(set((self.raiz / RUTA.parent).iterdir()), {self.raiz / RUTA, self.raiz / MANIFIESTO})
            self.assertEqual((self.raiz / RUTA).stat().st_mode & 0o777, 0o600)
            raise RuntimeError("interrumpida")
        self.assertFalse((self.raiz / RUTA).exists())
        self.assertEqual(list((self.raiz / RUTA.parent).glob(".cambra-*")), [])

    def test_preexistente_no_se_sobrescribe(self) -> None:
        """Un archivo previo pertenece a la instalación y la prueba lo conserva."""
        original = self.raiz / RUTA
        original.write_bytes(b"conservar")
        with self.assertRaises(FileExistsError), ci.copia_temporal(self.raiz, EJEMPLO):
            self.fail("Se sustituyó un archivo previo")
        self.assertEqual(original.read_bytes(), b"conservar")

    def test_un_proceso_real_ve_la_tabla_pero_ni_el_secreto_ni_su_valor_llegan_al_registro(self) -> None:
        """Un subproceso falla después de acceder al archivo y su salida privada queda filtrada."""
        with tempfile.TemporaryDirectory() as ejecutables:
            npm = Path(ejecutables) / "npm"
            programa = (
                "import os,sys,pathlib\n"
                "assert sys.argv[1:] == ['run','verificar']\n"
                f"assert {ci.VARIABLE!r} not in os.environ\n"
                f"assert pathlib.Path({str(RUTA)!r}).read_bytes() == {EJEMPLO!r}\n"
                "print('dato exclusivo de prueba');print('Ran 2 tests in 0.1s');sys.exit(1)\n"
            )
            npm.write_text(f'#!/bin/sh\nexec {shlex.quote(sys.executable)} -c {shlex.quote(programa)} "$@"\n')
            npm.chmod(0o700)
            salida = StringIO()
            with patch.dict(os.environ, {"PATH": ejecutables, ci.VARIABLE: SECRETO}), redirect_stdout(salida):
                self.assertEqual(ci.verificar(self.raiz, SECRETO), 1)
            self.assertEqual(salida.getvalue(), "Ran 2 tests in 0.1s\n")
        self.assertFalse((self.raiz / RUTA).exists())

    def test_la_cli_no_vuelca_el_secreto_al_rechazarlo(self) -> None:
        """Un valor de entorno inválido produce un diagnóstico público fijo."""
        run = subprocess.run(
            [sys.executable, "-m", ci.__name__, "--", "npm", "run", "verificar"],
            env={**os.environ, ci.VARIABLE: "sintetico-invalido"},
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(run.returncode, 1)
        self.assertNotIn("sintetico-invalido", run.stderr)
        self.assertEqual(run.stdout, "")

    def test_solo_campos_permitidos_y_rutas_de_pruebas_del_proyecto(self) -> None:
        """Los mensajes del ejecutor se reducen a los archivos de pruebas reconocidos."""
        prueba = self.raiz / "pruebas/test.ts"
        prueba.parent.mkdir()
        prueba.touch()
        detalle = {"file": str(prueba), "message": "dato privado"}
        evento = {"type": "test:fail", "data": detalle}
        self.assertEqual(
            ci.linea_publica(json.dumps(evento, separators=(",", ":")), self.raiz), "Fallo Node: pruebas/test.ts"
        )
        for externa in (
            "/etc/passwd",
            str(self.raiz / "datos/cambra.json"),
            str(self.raiz / "pruebas/../datos/cambra.json"),
        ):
            detalle["file"] = externa
            self.assertIsNone(ci.linea_publica(json.dumps(evento, separators=(",", ":")), self.raiz))
