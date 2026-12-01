"""El control de tramos resiste una escritura tardía sin perder la lectura anterior."""

import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from plataforma_datos.orquestacion import guardado_del_retorno as retorno
from plataforma_datos.orquestacion.almacen_de_ensayo import AlmacenDeEnsayo

BASE = "a" * 64


class ReservaDelPuntoDeRetorno(unittest.TestCase):
    """Monotonía del control y separación de los escritores de cada versión."""

    def setUp(self) -> None:
        """Crea un almacén SQLite local con el mismo formato y CAS que el del ensayo."""
        carpeta = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        conexion = sqlite3.connect(carpeta / "controles.sqlite")
        self.addCleanup(conexion.close)
        self.almacen = AlmacenDeEnsayo(carpeta / "objetos", conexion)
        self.tabla = retorno.guardar_blob(retorno.canonico({"version": 1, "tramos": []}), self.almacen)

    def _control(self, reserva: int) -> dict:
        return {
            "version": retorno.VERSION_CONTROL,
            "base": BASE,
            "codigo": "b" * 64,
            "runId": str(123 + reserva),
            "revisionReserva": reserva,
            "guardadoEn": "2026-12-01T04:30:00Z",
            "tabla": self.tabla,
        }

    def test_lectura_heredada_y_escritor_anterior_aislado(self) -> None:
        """Una vez confirmado v2, un escritor v1 solo puede cambiar el control de su formato."""
        anterior = self._control(6)
        anterior["version"] = 1
        del anterior["revisionReserva"]
        clave = retorno.clave_del_control(BASE, version=1)
        self.assertTrue(self.almacen.guardar_control(clave, retorno.canonico(anterior), None))
        self.assertEqual(retorno.control_vigente(BASE, self.almacen), anterior)

        vigente = self._control(8)
        self.assertTrue(retorno.avanzar_control(BASE, vigente, self.almacen))
        _, etag = self.almacen.leer_control(clave, retorno.MAX_CONTROL_BYTES)
        demora = {**anterior, "runId": "123"}
        self.assertTrue(self.almacen.guardar_control(clave, retorno.canonico(demora), etag))
        self.assertEqual(retorno.control_vigente(BASE, self.almacen), vigente)

    def test_reserva_anterior_llega_mas_tarde_y_no_escribe(self) -> None:
        """Ni la fecha ni la repetición pueden quitar el checkpoint de una reserva posterior."""
        vigente = self._control(8)
        self.assertTrue(retorno.avanzar_control(BASE, vigente, self.almacen))
        for anterior in (
            self._control(7),
            {**self._control(7), "guardadoEn": "2026-12-01T06:30:00Z"},
        ):
            with self.subTest(anterior=anterior), patch.object(self.almacen, "guardar_control") as guardar:
                self.assertFalse(retorno.avanzar_control(BASE, anterior, self.almacen))
                self.assertTrue(retorno.avanzar_control(BASE, vigente, self.almacen))
                guardar.assert_not_called()
        self.assertEqual(retorno.control_vigente(BASE, self.almacen), vigente)
        with self.assertRaises(ValueError):
            retorno.avanzar_control(BASE, {**vigente, "runId": "133"}, self.almacen)

    def test_otro_trabajo_gana_entre_lectura_y_escritura(self) -> None:
        """Si la CAS falla, la relectura vuelve a comparar la revisión de reserva."""
        self.assertTrue(retorno.avanzar_control(BASE, self._control(6), self.almacen))
        vigente = self._control(8)
        guardar = self.almacen.guardar_control

        def intercalar(clave: str, contenido: bytes, etag: str | None) -> bool:
            self.assertTrue(guardar(clave, retorno.canonico(vigente), etag))
            return guardar(clave, contenido, etag)

        with patch.object(self.almacen, "guardar_control", side_effect=intercalar) as intentar:
            self.assertFalse(retorno.avanzar_control(BASE, self._control(7), self.almacen))
            intentar.assert_called_once()
        self.assertEqual(retorno.control_vigente(BASE, self.almacen), vigente)

    def test_guardados_simultaneos_misma_reserva_no_retroceden(self) -> None:
        """El control observado antes de subir impide que una tabla tardía deshaga otra."""
        previo = self._control(8)
        self.assertTrue(retorno.avanzar_control(BASE, previo, self.almacen))
        _, etag_inicial = self.almacen.leer_control(retorno.clave_del_control(BASE), retorno.MAX_CONTROL_BYTES)
        nuevo = {**previo, "tabla": {"sha256": "c" * 64, "bytes": 123}}
        tardio = {**previo, "tabla": {"sha256": "d" * 64, "bytes": 456}}
        self.assertTrue(retorno.avanzar_control(BASE, nuevo, self.almacen, etag_inicial=etag_inicial))
        self.assertFalse(retorno.avanzar_control(BASE, tardio, self.almacen, etag_inicial=etag_inicial))
        # Un acuse perdido puede reconocerse con los bytes ya confirmados, aunque su ETag inicial sea antiguo.
        self.assertTrue(retorno.avanzar_control(BASE, nuevo, self.almacen, etag_inicial=etag_inicial))
        _, etag_nuevo = self.almacen.leer_control(retorno.clave_del_control(BASE), retorno.MAX_CONTROL_BYTES)
        self.assertTrue(retorno.avanzar_control(BASE, tardio, self.almacen, etag_inicial=etag_nuevo))
        self.assertEqual(retorno.control_vigente(BASE, self.almacen), tardio)

    def test_carrera_misma_reserva_y_acuse_perdido(self) -> None:
        """Una CAS vencida no pisa al ganador; un PUT aceptado se confirma con los bytes leídos."""
        inicial = self._control(8)
        self.assertTrue(retorno.avanzar_control(BASE, inicial, self.almacen))
        _, etag = self.almacen.leer_control(retorno.clave_del_control(BASE), retorno.MAX_CONTROL_BYTES)
        ganador = {**inicial, "tabla": {"sha256": "c" * 64, "bytes": 123}}
        perdedor = {**inicial, "tabla": {"sha256": "d" * 64, "bytes": 456}}
        guardar = self.almacen.guardar_control

        def intercalar(clave: str, contenido: bytes, esperado: str | None) -> bool:
            self.assertTrue(guardar(clave, retorno.canonico(ganador), esperado))
            return guardar(clave, contenido, esperado)

        with patch.object(self.almacen, "guardar_control", side_effect=intercalar):
            self.assertFalse(retorno.avanzar_control(BASE, perdedor, self.almacen, etag_inicial=etag))
        contenido, etag_ganador = self.almacen.leer_control(retorno.clave_del_control(BASE), retorno.MAX_CONTROL_BYTES)
        self.assertEqual(contenido, retorno.canonico(ganador))

        def perder_acuse(clave: str, contenido: bytes, esperado: str | None) -> bool:
            self.assertTrue(guardar(clave, contenido, esperado))
            raise OSError("acuse perdido")

        with patch.object(self.almacen, "guardar_control", side_effect=perder_acuse):
            self.assertTrue(retorno.avanzar_control(BASE, perdedor, self.almacen, etag_inicial=etag_ganador))
        contenido, _ = self.almacen.leer_control(retorno.clave_del_control(BASE), retorno.MAX_CONTROL_BYTES)
        self.assertEqual(contenido, retorno.canonico(perdedor))
