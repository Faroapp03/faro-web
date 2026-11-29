"""El registro de peticiones del ciclo llega al almacén privado junto al diario, y se lee de vuelta como una tabla.

El supervisor es el de verdad (`ejecutar_mantenimiento.main`) con el almacén del ensayo, que exige las mismas claves
que el remoto. El motor es un doble que deja el registro donde lo deja el informe del ciclo: en la carpeta de
ejecuciones del candidato.
"""

import contextlib
import gzip
import io
import json
import os
import sqlite3
import unittest
from collections.abc import Callable
from pathlib import Path
from unittest.mock import Mock, patch

from plataforma_datos.comun.nucleo import ErrorFuente
from plataforma_datos.orquestacion import archivo_diario, archivo_peticiones
from plataforma_datos.orquestacion import diario_mantenimiento as diario
from plataforma_datos.orquestacion import ejecutar_mantenimiento as cli
from plataforma_datos.orquestacion.almacen_de_ensayo import AlmacenDeEnsayo
from plataforma_datos.orquestacion.pruebas import test_ejecutar_mantenimiento as casos_cli
from plataforma_datos.orquestacion.pruebas.test_resumen_diario import _AlmacenEnMemoria

RUN, INTENTO = "123", "1"
EJECUCION = archivo_diario.Ejecucion(RUN, INTENTO, "ejecutar")
CLAVE = "peticiones/123/1/ejecutar.json"
INFORMES = "var/actualizacion/ejecuciones"
RECHAZADO = {"version": 1, "estado": "aplicado", "resultado": "rechazado"}


def intento(**cambios: object) -> dict[str, object]:
    """Un intento con la forma que escribe el registro de peticiones.

    Returns:
        Sus campos, con los cambios pedidos.
    """
    base = {
        "instante_utc": "2026-11-29T04:36:01.120Z",
        "servidor": "datos.example.org",
        "metodo": "GET",
        "ruta": "/api/cursos",
        "parametros": ["pagina"],
        "intento": 1,
        "salto": 0,
        "enviada": True,
        "espera_previa_s": 0.5,
        "escalon_antes_s": 0.5,
        "codigo": 200,
        "error": None,
        "bytes": 18234,
        "duracion_s": 0.412,
        "retry_after_s": None,
        "decision": "correcta",
        "espera_s": None,
        "escalon_despues_s": 0.5,
        "rendido": False,
        "aplazado": False,
        "fuente": "cursos.fuentes.fundae",
        "paso": "descargar",
    }
    return base | cambios


PROTESTA = intento(
    instante_utc="2026-11-29T04:36:02.000Z", codigo=429, bytes=None, retry_after_s=30.0, decision="protesta"
) | {"espera_s": 30.0, "escalon_despues_s": 2.0, "aplazado": True}
CAIDA = intento(instante_utc="2026-11-29T04:36:40.000Z", servidor="otra.example.net", codigo=503, bytes=None) | {
    "decision": "web-caida"
}
SIN_RED = intento(instante_utc="2026-11-29T04:36:41.000Z", servidor="otra.example.net", codigo=None, bytes=None) | {
    "error": "ConnectionResetError",
    "decision": "web-caida",
}
NO_ENVIADA = intento(instante_utc="2026-11-29T04:36:50.000Z", codigo=None, bytes=None, enviada=False) | {
    "error": "ServidorAplazado",
    "decision": "no-enviada",
}
INTENTOS = [intento(), PROTESTA, CAIDA, SIN_RED, NO_ENVIADA]


def jsonl(intentos: list[dict[str, object]]) -> str:
    """Las líneas de un registro.

    Returns:
        Una línea JSON por intento.
    """
    return "".join(json.dumps(dato, ensure_ascii=False, separators=(",", ":")) + "\n" for dato in intentos)


class _SubidaCaida(AlmacenDeEnsayo):
    """El almacén del ensayo, que no recibe el objeto del registro de peticiones."""

    def guardar(self, clave: str, origen: Path, huella: str, bytes_esperados: int) -> None:
        if origen.name.endswith(".jsonl.gz"):
            raise OSError("almacén caído")
        super().guardar(clave, origen, huella, bytes_esperados)


class ConSupervisor(unittest.TestCase):
    """El supervisor de verdad con el almacén del ensayo y un motor que deja, o no, su registro."""

    def setUp(self) -> None:
        """Prepara el runner sintético de las pruebas del supervisor y un almacén del ensayo."""
        casos_cli.EjecutarMantenimientoTest.setUp(self)
        conexion = sqlite3.connect(self.raiz / "control.sqlite")
        self.addCleanup(conexion.close)
        self.almacen = AlmacenDeEnsayo(self.raiz / "objetos", conexion)
        self.registro = self.trabajo / "candidato.jsonl"
        self.candidato = self.trabajo / "run-123-1" / "candidato"

    def dejar(self, nombre: str, contenido: str) -> Path:
        """Deja un registro donde lo deja el informe del ciclo.

        Returns:
            Su ruta.
        """
        carpeta = self.candidato / INFORMES
        carpeta.mkdir(parents=True, exist_ok=True)
        ruta = carpeta / nombre
        ruta.write_text(contenido, encoding="utf-8")
        return ruta

    def supervisar(self, motor: Callable[..., dict], orden: list[str] | None = None) -> tuple[int, str, str]:
        """Lanza el supervisor con ese motor.

        Returns:
            El código de salida y lo que escribió por la salida estándar y por la de errores.
        """
        salida, consola = io.StringIO(), io.StringIO()
        ejecutar = ["ejecutar", str(self.checkout), str(self.trabajo), "--registro", str(self.registro)]
        with (
            patch.dict(os.environ, self.entorno, clear=True),
            patch.object(cli, "_checkout_limpio"),
            patch.object(cli, "configuracion_privada", return_value=Mock()),
            patch.object(cli, "AlmacenS3", side_effect=lambda *_: contextlib.nullcontext(self.almacen)),
            patch.object(cli, "ClienteMantenimientoGitHub"),
            patch.object(cli, "ejecutar_trabajo", side_effect=motor),
            contextlib.redirect_stdout(salida),
            contextlib.redirect_stderr(consola),
        ):
            codigo = cli.main(orden or ejecutar)
        return codigo, salida.getvalue(), consola.getvalue()

    def anotado(self) -> dict[str, object]:
        """La línea del diario local que dice cómo fue el archivo del registro.

        Returns:
            El evento `archivo-peticiones`.
        """
        lineas = [json.loads(linea) for linea in self.registro.read_text(encoding="utf-8").splitlines()]
        (evento,) = [linea for linea in lineas if linea["fase"] == archivo_peticiones.FASE]
        return evento


class DelCandidatoAlAlmacen(ConSupervisor):
    """Lo que el motor deja en el candidato queda archivado, comprimido, pase lo que pase con el ciclo."""

    def test_ida_y_vuelta_con_el_ciclo_rechazado(self) -> None:
        """Un ciclo rechazado archiva igual su registro, antes que el diario, y se lee de vuelta idéntico."""

        def motor(*_: object, **__: object) -> dict:
            self.dejar("2026-11-29-043512.peticiones.jsonl", jsonl(INTENTOS[:3]))
            self.dejar("2026-11-29-051000.peticiones.jsonl", jsonl(INTENTOS[3:]))
            return RECHAZADO

        codigo, salida, consola = self.supervisar(motor)
        self.assertEqual((codigo, json.loads(salida)), (0, RECHAZADO))
        indice = json.loads(self.almacen.leer_control(CLAVE, 1024)[0])
        self.assertEqual((indice["version"], indice["lineas"]), (1, len(INTENTOS)))
        comprimido = (self.raiz / "objetos" / "blobs" / indice["sha256"]).read_bytes()
        self.assertEqual(gzip.decompress(comprimido).decode(), jsonl(INTENTOS))
        self.assertLess(indice["bytes"], indice["bytesSinComprimir"])
        self.assertEqual(archivo_peticiones.leer(self.almacen, EJECUCION), (INTENTOS, 0))
        self.assertEqual((self.anotado()["estado"], self.anotado()["lineas"]), ("guardado", len(INTENTOS)))
        # El diario archivado ya lo dice: el registro se archiva antes que él.
        self.assertIn('"fase":"archivo-peticiones","estado":"guardado"', archivo_diario.leer(self.almacen, *EJECUCION))
        # La consola pública solo dice la fase y su estado: ni servidores ni rutas.
        self.assertIn('{"fase":"archivo-peticiones","estado":"guardado"}', consola)
        for privado in ("datos.example.org", "/api/cursos", "cursos.fuentes.fundae"):
            self.assertNotIn(privado, salida + consola)

    def test_si_el_motor_falla_el_registro_se_archiva_igual(self) -> None:
        """El supervisor termina con error y lo que el motor llegó a dejar queda en el almacén."""

        def motor(*_: object, **__: object) -> dict:
            self.dejar("2026-11-29-043512.peticiones.jsonl", jsonl(INTENTOS))
            raise ErrorFuente("el motor no terminó")

        codigo, salida, _ = self.supervisar(motor)
        self.assertEqual((codigo, salida), (1, ""))
        self.assertEqual(archivo_peticiones.leer(self.almacen, EJECUCION), (INTENTOS, 0))

    def test_sin_registro_no_se_archiva_nada_y_el_ciclo_sigue(self) -> None:
        """Un ciclo sin descargas no deja registro: el diario dice «ausente» y no hay índice."""
        codigo, salida, _ = self.supervisar(lambda *_, **__: RECHAZADO)
        self.assertEqual((codigo, json.loads(salida)), (0, RECHAZADO))
        self.assertEqual(self.anotado()["estado"], "ausente")
        self.assertIsNone(self.almacen.leer_control(CLAVE, 1024))
        with self.assertRaises(archivo_peticiones.RegistroAusente):
            archivo_peticiones.leer(self.almacen, EJECUCION)

    def test_una_subida_fallida_no_tumba_el_ciclo_y_queda_anotada(self) -> None:
        """El almacén no recibe el objeto: el resultado del ciclo es el mismo y el diario dice «pendiente»."""
        self.almacen = _SubidaCaida(self.raiz / "objetos caidos", self.almacen.conexion)
        self.dejar("2026-11-29-043512.peticiones.jsonl", jsonl(INTENTOS))
        codigo, salida, _ = self.supervisar(lambda *_, **__: RECHAZADO)
        self.assertEqual((codigo, json.loads(salida)), (0, RECHAZADO))
        evento = self.anotado()
        self.assertEqual((evento["estado"], evento["causa"]), ("pendiente", "almacen-no-confirmado"))
        self.assertIsNone(self.almacen.leer_control(CLAVE, 1024))
        # El diario sí se archiva, con esa anotación dentro.
        self.assertIn(
            '"estado":"pendiente","causa":"almacen-no-confirmado"', archivo_diario.leer(self.almacen, *EJECUCION)
        )

    def test_lo_que_pasa_del_tope_ya_comprimido_no_se_sube(self) -> None:
        """Con el tope bajado, el registro comprimido no cabe: no hay índice ni objeto y el diario lo dice."""
        self.dejar("2026-11-29-043512.peticiones.jsonl", jsonl(INTENTOS))
        with patch.object(archivo_peticiones, "MAX_COMPRIMIDO", 64):
            codigo, _, _ = self.supervisar(lambda *_, **__: RECHAZADO)
        self.assertEqual((codigo, self.anotado()["estado"]), (0, "excede-tope"))
        self.assertIsNone(self.almacen.leer_control(CLAVE, 1024))
        # El único objeto del almacén es el diario: ninguno es un gzip.
        objetos = [ruta.read_bytes()[:2] for ruta in (self.raiz / "objetos" / "blobs").iterdir()]
        self.assertEqual([cabecera == b"\x1f\x8b" for cabecera in objetos], [False])

    def test_lo_que_no_es_un_archivo_del_candidato_no_se_lee(self) -> None:
        """Un enlace, un registro mayor que el tope de lectura o un nombre ajeno no llegan al almacén."""
        secreto = self.raiz / "ajeno.txt"
        secreto.write_text("contenido ajeno al candidato\n", encoding="utf-8")
        carpeta = self.candidato / INFORMES
        carpeta.mkdir(parents=True)
        (carpeta / "2026-11-29-043512.peticiones.jsonl").symlink_to(secreto)
        with diario.abrir(self.registro, {"run": RUN}, consola=False):
            self.assertEqual(archivo_peticiones.archivar(self.candidato, self.almacen, EJECUCION), "ilegible")
            (carpeta / "2026-11-29-043512.peticiones.jsonl").unlink()
            self.dejar("2026-11-29-043512.peticiones.jsonl", jsonl(INTENTOS))
            with patch.object(archivo_peticiones, "MAX_SIN_COMPRIMIR", 100):
                self.assertEqual(archivo_peticiones.archivar(self.candidato, self.almacen, EJECUCION), "ilegible")
            (carpeta / "2026-11-29-043512.peticiones.jsonl").unlink()
            self.dejar("otro.peticiones.jsonl", jsonl(INTENTOS))
            self.dejar("2026-11-29-043512.json", "{}")
            self.assertEqual(archivo_peticiones.archivar(self.candidato, self.almacen, EJECUCION), "ausente")
        self.assertIsNone(self.almacen.leer_control(CLAVE, 1024))


class LaOrdenDeLectura(ConSupervisor):
    """`mantenimiento:peticiones` recupera el registro, coteja su huella y lo enseña como una tabla."""

    def setUp(self) -> None:
        """Archiva un registro con una línea hostil y otra que no es un intento."""
        super().setUp()
        hostil = intento(instante_utc="2026-11-29T04:37:00.000Z", ruta="/\x1b[31mrojo", parametros=[])
        self.dejar("2026-11-29-043512.peticiones.jsonl", jsonl([*INTENTOS, hostil]) + '{"servidor":"x","clave":"s3"}\n')
        self.supervisar(lambda *_, **__: RECHAZADO)

    def leer(self, *opciones: str) -> tuple[int, str, str]:
        """Lanza la orden de lectura.

        Returns:
            El código de salida y lo que imprimió por cada salida.
        """
        return self.supervisar(Mock(), ["peticiones", RUN, "--intento", INTENTO, *opciones])

    def test_la_tabla_lleva_cada_intento_con_lo_que_decidio_el_ritmo(self) -> None:
        """Hora, servidor, método, ruta, código, bytes, duración, decisión y escalón; nada con forma extraña."""
        codigo, tabla, errores = self.leer()
        self.assertEqual((codigo, errores), (0, ""))
        lineas = tabla.splitlines()
        self.assertEqual(lineas[0].split()[:3], ["HORA", "(UTC)", "SERVIDOR"])
        self.assertEqual(
            lineas[2].split(),
            ["04:36:01.120", "datos.example.org", "GET", "/api/cursos?…", "200", "18234", "0.412", "s", "correcta"]
            + ["0.5", "→", "0.5"],
        )
        self.assertEqual(lineas[3].split()[4:], ["429", "—", "0.412", "s", "protesta", "0.5", "→", "2"])
        self.assertIn("ConnectionResetError", lineas[5])
        self.assertEqual(lineas[-1], "6 de 6 intentos; 1 líneas descartadas por su forma")
        self.assertIn("/?[31mrojo", tabla)
        for ajeno in ("\x1b", "s3", "clave"):
            self.assertNotIn(ajeno, tabla)

    def test_los_filtros_dejan_las_protestas_los_errores_o_un_servidor(self) -> None:
        """Cada filtro por separado y juntos."""
        casos = (
            (("--solo-protestas",), ["429"]),
            (("--solo-errores",), ["429", "503", "ConnectionResetError", "ServidorAplazado"]),
            (("--servidor", "otra.example.net"), ["503", "ConnectionResetError"]),
            (("--servidor", "otra.example.net", "--solo-protestas"), []),
        )
        for opciones, esperados in casos:
            with self.subTest(opciones=opciones):
                codigo, tabla, _ = self.leer(*opciones)
                filas = tabla.splitlines()[2:-2]
                self.assertEqual((codigo, [fila.split()[4] for fila in filas]), (0, esperados))
                self.assertTrue(tabla.endswith(f"{len(esperados)} de 6 intentos; 1 líneas descartadas por su forma\n"))

    def test_sin_registro_archivado_lo_dice_y_termina_con_error(self) -> None:
        """Otra ejecución, u otro intento, no tiene registro: un mensaje fijo y código 1."""
        codigo, tabla, errores = self.supervisar(Mock(), ["peticiones", RUN, "--intento", "2"])
        self.assertEqual((codigo, tabla), (1, ""))
        self.assertEqual(errores, "No hay registro de peticiones archivado para esa ejecución.\n")

    def test_un_objeto_que_no_coincide_con_su_indice_no_se_muestra(self) -> None:
        """Con un almacén que no coteja, la orden comprueba ella la huella y el tamaño expandido."""
        memoria = _AlmacenEnMemoria()
        with diario.abrir(self.registro, {"run": RUN}, consola=False):
            self.assertEqual(archivo_peticiones.archivar(self.candidato, memoria, EJECUCION), "guardado")
        (blob,) = memoria.objetos
        self.assertEqual(len(archivo_peticiones.leer(memoria, EJECUCION)[0]), len(INTENTOS) + 1)
        bueno = memoria.objetos[blob]
        for alterado in (gzip.compress(b'{"otra":"cosa"}\n', mtime=0), bueno[:-1], bueno + b"\0"):
            with self.subTest(bytes=len(alterado)), self.assertRaises(ValueError):
                memoria.objetos[blob] = alterado
                archivo_peticiones.leer(memoria, EJECUCION)


if __name__ == "__main__":
    unittest.main()
