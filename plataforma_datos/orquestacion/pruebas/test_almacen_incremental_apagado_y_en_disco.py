"""El almacén incremental solo escribe cuando se le pide, y sus generaciones se restauran en disco byte a byte."""

import copy
import json
import sqlite3
import unittest
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from plataforma_datos.orquestacion import almacen_generaciones as remoto
from plataforma_datos.orquestacion import bloques_almacen as v1
from plataforma_datos.orquestacion import bloques_incrementales as incremental
from plataforma_datos.orquestacion import ejecutor_operativo as ejecutor
from plataforma_datos.orquestacion.almacen_de_ensayo import AlmacenDeEnsayo
from plataforma_datos.orquestacion.pruebas.test_almacen_artefactos import REVISION
from plataforma_datos.orquestacion.pruebas.test_bloques_incrementales import DosGeneraciones, Medidor


class PruebaInterruptorDelAlmacenIncremental(DosGeneraciones):
    """Sin la generación anterior, la conservación es la del formato v1 y no toca ninguna clave del v2."""

    def claves_v2(self) -> list[tuple[str, str]]:
        """Las operaciones del almacén que nombran una clave del índice v2.

        Returns:
            Los eventos con una clave bajo `agrupaciones/v2/`.
        """
        return [evento for evento in self.almacen.eventos if evento[1].startswith("agrupaciones/v2/")]

    def test_sin_anterior_las_operaciones_son_exactamente_las_del_escritor_v1(self) -> None:
        """Mismas operaciones, en el mismo orden y con los mismos bytes que `guardar_archivos` y su marcador."""
        esperado = copy.deepcopy(self.almacen)
        esperado.eventos.clear()
        ruta = self.segunda / "manifiesto.json"
        v1.guardar_archivos(
            self.segunda / "contenido", json.loads(ruta.read_bytes())["archivos"], self.marcador, esperado
        )
        esperado.guardar(self.marcador, ruta, self.h2, ruta.stat().st_size)
        self.almacen.eventos.clear()
        remoto.guardar_generacion(self.segunda, REVISION, self.h2, self.almacen)
        self.assertEqual(self.almacen.eventos, esperado.eventos)
        self.assertEqual(self.almacen.objetos, esperado.objetos)
        self.assertEqual(self.claves_v2(), [])
        self.assertIn(f"agrupaciones/v1/generaciones/{self.h2}.sha256", self.almacen.objetos)

    def test_restaurar_una_generacion_v1_no_consulta_el_indice_v2(self) -> None:
        """La lectura de lo que ya existe en el almacén hace las mismas peticiones que antes."""
        remoto.guardar_generacion(self.segunda, REVISION, self.h2, self.almacen)
        self.almacen.eventos.clear()
        self.exigir_restauracion_identica("restaurada-v1", self.segunda, self.h2)
        self.assertEqual(self.claves_v2(), [])

    def test_con_los_dos_indices_la_lectura_usa_el_v1_y_sin_el_v1_usa_el_v2(self) -> None:
        """Una generación guardada en los dos formatos se restaura igual por cualquiera de ellos."""
        resumen = self.guardar()
        self.assertEqual(remoto.guardar_generacion(self.segunda, REVISION, self.h2, self.almacen), resumen)
        self.almacen.eventos.clear()
        self.exigir_restauracion_identica("por-v1", self.segunda, self.h2)
        self.assertEqual(self.claves_v2(), [])
        del self.almacen.objetos[f"agrupaciones/v1/generaciones/{self.h2}.sha256"]
        self.exigir_restauracion_identica("por-v2", self.segunda, self.h2)
        self.assertEqual(self.claves_v2(), [("leer", self.puntero)])

    def test_sin_ningun_indice_se_leen_los_blobs_individuales(self) -> None:
        """La ausencia confirmada de los dos índices deja la lectura histórica, objeto por objeto."""
        ruta = self.segunda / "manifiesto.json"
        archivos = json.loads(ruta.read_bytes())["archivos"]
        v1.guardar_archivos(self.segunda / "contenido", archivos, self.marcador, self.almacen, desde_contenidos=10**6)
        self.almacen.guardar(self.marcador, ruta, self.h2, ruta.stat().st_size)
        self.almacen.eventos.clear()
        self.exigir_restauracion_identica("por-blobs", self.segunda, self.h2)
        self.assertEqual(self.claves_v2(), [("leer", self.puntero)])

    def test_por_debajo_del_umbral_de_contenidos_la_anterior_no_se_usa(self) -> None:
        """Con menos contenidos distintos que el umbral, la generación viaja en blobs individuales, como antes."""
        with patch.object(remoto, "DESDE_CONTENIDOS", 10**6):
            resumen = remoto.guardar_generacion(
                self.segunda, REVISION, self.h2, self.almacen, anterior=(self.primera, REVISION, "f" * 64)
            )
        self.assertEqual(resumen["sha256Manifiesto"], self.h2)
        self.assertEqual(self.claves_v2(), [])

    def test_ejecutor_conserva_por_tramos_solo_con_el_interruptor_encendido(self) -> None:
        """Apagado conserva en v1; encendido, parte de la base operativa sellada, también en un intento rechazado."""
        job = self.raiz / "trabajo"
        job.mkdir()
        self.origen.rename(job / "candidato")
        self.primera.rename(job / "generacion-base")
        referencia = {
            "baseOperativa": {"revisionCodigo": REVISION, "sha256Manifiesto": self.h1},
            "ultimaValidada": {"revisionCodigo": REVISION, "sha256Manifiesto": "d" * 64},
        }
        indice_v1 = f"agrupaciones/v1/generaciones/{self.h2}.sha256"
        for encendido, presente, ausente in ((False, indice_v1, self.puntero), (True, self.puntero, indice_v1)):
            with self.subTest(almacen_incremental=encendido):
                almacen = copy.deepcopy(self.almacen)
                configuracion = SimpleNamespace(revision_codigo=REVISION, almacen_incremental=encendido)
                descriptor = ejecutor._conservar_generacion(
                    configuracion, job, b'{"resultado":"rechazado"}', referencia, almacen
                )
                self.assertEqual(descriptor, {"revisionCodigo": REVISION, "sha256Manifiesto": self.h2})
                self.assertIn(presente, almacen.objetos)
                self.assertNotIn(ausente, almacen.objetos)
                self.assertIn(self.marcador, almacen.objetos)
                (job / "generacion-intento").rename(job / f"intento-{encendido}")

    def test_la_configuracion_del_ejecutor_lo_trae_apagado(self) -> None:
        """El interruptor es un booleano explícito que nace apagado."""
        campos = ejecutor.ConfiguracionEjecutorOperativo.__dataclass_fields__
        self.assertIs(campos["almacen_incremental"].default, False)


class PruebaRestauracionEnDisco(DosGeneraciones):
    """Objetos reales en disco y controles en SQLite, con el almacén del ensayo del producto."""

    def almacen_nuevo(self) -> AlmacenDeEnsayo:
        """Un almacén en la carpeta de la prueba.

        Returns:
            El almacén de ensayo, con sus controles cerrados al terminar.
        """
        conexion = sqlite3.connect(self.raiz / "controles.sqlite")
        self.enterContext(closing(conexion))
        return AlmacenDeEnsayo(self.raiz / "objetos", conexion)

    def objeto(self, clave: str) -> Path:
        """Archivo en disco de un objeto del almacén.

        Returns:
            Su ruta.
        """
        return self.raiz / "objetos" / clave

    def control(self, clave: str) -> bytes | None:
        """Valor de un control, o None si no existe.

        Returns:
            Los bytes del control.
        """
        lectura = self.almacen.leer_control(clave, 64)
        return None if lectura is None else lectura[0]

    def test_cadena_v1_v2_v2_se_restaura_identica_en_disco_con_cada_formato(self) -> None:
        """Cada generación de la cadena, la v1 de partida incluida, vuelve del disco byte a byte."""
        self.guardar()
        self.cambiar(100, "tercera")
        self.cambiar(421, "otro añadido")
        tercera, h3 = self.exportar("tercera")
        remoto.guardar_generacion(tercera, REVISION, h3, self.almacen, anterior=(self.segunda, REVISION, self.h2))
        self.assertIsNotNone(self.control(f"agrupaciones/v1/generaciones/{self.h1}.sha256"))
        for huella in (self.h2, h3):
            self.assertIsNone(self.control(f"agrupaciones/v1/generaciones/{huella}.sha256"))
            self.assertIsNotNone(self.control(f"agrupaciones/v2/generaciones/{huella}.sha256"))
        for nombre, origen, huella in (
            ("r1", self.primera, self.h1),
            ("r2", self.segunda, self.h2),
            ("r3", tercera, h3),
        ):
            with self.subTest(generacion=nombre):
                self.exigir_restauracion_identica(nombre, origen, huella)
        # La tercera referencia bloques escritos por la primera: no es autónoma respecto de sus objetos.
        bloque = self.objeto(
            "blobs/"
            + self.objeto("blobs/" + self.control(f"agrupaciones/v1/generaciones/{self.h1}.sha256").decode())
            .read_bytes()[:32]
            .hex()
        )
        bloque.rename(bloque.with_name("retirado"))
        with self.assertRaises(remoto.AlmacenGeneracionesInvalido):
            remoto.recuperar_generacion(self.raiz / "huerfana", REVISION, h3, self.almacen)
        self.exigir_sin_restos("huerfana")
        bloque.with_name("retirado").rename(bloque)
        self.exigir_restauracion_identica("r3-otra-vez", tercera, h3)

    def test_un_byte_cambiado_en_un_bloque_referido_impide_restaurar(self) -> None:
        """La restauración lee y coteja en disco cada bloque heredado, no solo los que escribió la generación."""
        self.guardar()
        indice = self.objeto("blobs/" + self.control(f"agrupaciones/v1/generaciones/{self.h1}.sha256").decode())
        bloque = self.objeto("blobs/" + indice.read_bytes()[:32].hex())
        cuerpo = bytearray(bloque.read_bytes())
        cuerpo[len(cuerpo) // 2] ^= 1
        bloque.chmod(0o600)
        bloque.write_bytes(bytes(cuerpo))
        with self.assertRaises(remoto.AlmacenGeneracionesInvalido):
            remoto.recuperar_generacion(self.raiz / "alterada", REVISION, self.h2, self.almacen)
        self.exigir_sin_restos("alterada")


class SinCotejo(Medidor):
    """Un transporte que entrega lo que tiene sin comprobar su huella: la comprobación queda toda en el llamador."""

    def recuperar(self, clave: str, destino_nuevo: Path, sha256: str, bytes_maximos: int) -> None:
        """Escribe los bytes guardados bajo la clave, sean o no los de su huella."""
        del sha256, bytes_maximos
        destino_nuevo.write_bytes(self.objetos[clave])


class PruebaTransporteQueNoCoteja(DosGeneraciones):
    """El formato v2 no descansa en que el transporte verifique: coteja él cada objeto que nombra su índice."""

    def almacen_nuevo(self) -> SinCotejo:
        """El transporte crédulo.

        Returns:
            Un almacén que no comprueba lo que entrega.
        """
        return SinCotejo()

    def test_un_bloque_heredado_alterado_fuera_de_lo_que_se_usa_tambien_se_rechaza(self) -> None:
        """Un byte cambiado en un miembro que la generación ya no usa deja de ser el objeto que nombra el índice."""
        self.guardar()
        archivos = [json.loads((g / "manifiesto.json").read_bytes())["archivos"] for g in (self.primera, self.segunda)]
        vigentes = {archivo["sha256"] for archivo in archivos[1]}
        grupos = v1._grupos(v1._contenidos(archivos[0]))
        indice = self.almacen.objetos[
            "blobs/" + self.almacen.objetos[f"agrupaciones/v1/generaciones/{self.h1}.sha256"].decode()
        ]
        referidos = {
            fila[0].hex()
            for fila in incremental.FILA.iter_unpack(
                self.almacen.objetos["blobs/" + self.almacen.objetos[self.puntero].decode()]
            )
        }
        numero, inicio = next(
            (i, sum(c.tamano for c in grupo[:j]))
            for i, grupo in enumerate(grupos)
            for j, c in enumerate(grupo)
            if c.sha256 not in vigentes and indice[i * 32 : (i + 1) * 32].hex() in referidos
        )
        clave = "blobs/" + indice[numero * 32 : (numero + 1) * 32].hex()
        cuerpo = bytearray(self.almacen.objetos[clave])
        cuerpo[inicio] ^= 1
        self.almacen.objetos[clave] = bytes(cuerpo)
        with self.assertRaises(remoto.AlmacenGeneracionesInvalido):
            remoto.recuperar_generacion(self.raiz / "con-bloque-ajeno", REVISION, self.h2, self.almacen)
        self.exigir_sin_restos("con-bloque-ajeno")
        # Tampoco sirve de partida para la generación siguiente.
        self.cambiar(100, "tercera")
        tercera, h3 = self.exportar("tercera")
        with self.assertRaises(remoto.AlmacenGeneracionesInvalido):
            remoto.guardar_generacion(tercera, REVISION, h3, self.almacen, anterior=(self.segunda, REVISION, self.h2))
        self.assertNotIn(f"generaciones/{h3}.json", self.almacen.objetos)


if __name__ == "__main__":
    unittest.main()
