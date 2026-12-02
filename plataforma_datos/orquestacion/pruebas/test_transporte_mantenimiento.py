"""Sockets en memoria: separar conexión, envío de recibo y espera de cabeceras sin usar la red."""

from __future__ import annotations

import socket
import threading
import time
import unittest
from contextlib import ExitStack, nullcontext
from unittest import mock

import urllib3
from urllib3.connection import HTTPSConnection

from plataforma_datos.orquestacion import cliente_mantenimiento as cliente
from plataforma_datos.orquestacion import transporte_mantenimiento as transporte

ORIGEN = "https://autoridad.invalid"
CUERPO = b"x" * (3 * 1024 * 1024)
VENTANA_CORTA = 0.08
VENTANA_LARGA = 2
PAUSA_RECEPTOR = 0.25
TAM_BUFFER = 8192
RESPUESTA = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}"


def _bytes_pendientes(receptor: socket.socket) -> int:
    datos = b""
    while b"\r\n\r\n" not in datos:
        bloque = receptor.recv(TAM_BUFFER)
        if not bloque:
            raise ConnectionAbortedError
        datos += bloque
    cabeceras, cuerpo = datos.split(b"\r\n\r\n", 1)
    longitud = int(cabeceras.lower().split(b"content-length: ")[1].split(b"\r\n")[0])
    return longitud - len(cuerpo)


class PruebaTransporteMantenimiento(unittest.TestCase):
    """El otro extremo de una pareja de sockets controla en qué frontera se detiene el intercambio."""

    def setUp(self) -> None:
        """Prepara el cliente oficial, con destinatario ficticio y sin la pausa entre dominios."""
        self.pila = ExitStack()
        self.addCleanup(self.pila.close)
        self.pila.enter_context(
            mock.patch.object(cliente, "cabeceras_identidad", return_value={"User-Agent": "prueba"})
        )
        self.pila.enter_context(mock.patch.object(cliente, "turno_por_dominio", return_value=nullcontext()))
        self.pila.enter_context(mock.patch.object(cliente, "CONEXION_S", VENTANA_CORTA))
        self.registro = self.pila.enter_context(mock.patch.object(transporte.diario, "anotar"))
        self.cliente = self.pila.enter_context(cliente.ClienteMantenimientoGitHub(ORIGEN, "https://oidc.invalid/", "x"))
        self.cabeceras = threading.Event()
        self.completo = threading.Event()
        self.liberar = threading.Event()
        self.plazos_conexion: list[float] = []

    def pedir(
        self, cuerpo: bytes, *, escritura: float = VENTANA_LARGA, lectura: float = VENTANA_LARGA, fase: float = 3
    ) -> dict:
        """Llama una vez por el mismo cliente con plazos menores para no ralentizar la batería.

        Returns:
            La confirmación del receptor en memoria.
        """
        with (
            mock.patch.object(cliente, "ESCRITURA_S", escritura),
            mock.patch.object(cliente, "LECTURA_S", lectura),
            cliente._solo_errores_cerrados(),
        ):
            return self.cliente._pedir(ORIGEN + cliente.RUTA_RESULTADO, "ficticio", time.monotonic() + fase, cuerpo)

    def _atender(self, receptor: socket.socket, escenario: str) -> None:
        with receptor:
            try:
                pendientes = _bytes_pendientes(receptor)
                self.cabeceras.set()
                if escenario == "subida-lenta":
                    time.sleep(PAUSA_RECEPTOR)
                elif escenario == "envio-bloqueado":
                    self.liberar.wait(VENTANA_LARGA)
                while pendientes > 0:
                    bloque = receptor.recv(TAM_BUFFER)
                    if not bloque:
                        return
                    pendientes -= len(bloque)
                self.completo.set()
                separador = 0
                if escenario == "sin-cuerpo":
                    separador = RESPUESTA.index(b"\r\n\r\n") + len(b"\r\n\r\n")
                    receptor.sendall(RESPUESTA[:separador])
                if escenario in {"sin-cabeceras", "sin-cuerpo"}:
                    self.liberar.wait(VENTANA_LARGA)
                receptor.sendall(RESPUESTA[separador:])
            except OSError:
                return

    def preparar_receptor(self, escenario: str) -> None:
        """Acota los dos extremos; solo se sustituye el establecimiento físico por el socket en memoria."""
        emisor, receptor = socket.socketpair()
        emisor.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, TAM_BUFFER)
        receptor.settimeout(VENTANA_LARGA)
        self.pila.callback(emisor.close)

        def conectar(conexion: HTTPSConnection) -> None:
            self.plazos_conexion.append(float(conexion.timeout))
            emisor.settimeout(conexion.timeout)
            conexion.sock = emisor
            conexion.is_verified = True

        self.pila.enter_context(mock.patch.object(HTTPSConnection, "connect", conectar))

        hilo = threading.Thread(target=self._atender, args=(receptor, escenario), daemon=True)
        hilo.start()
        self.addCleanup(hilo.join, VENTANA_LARGA)
        self.addCleanup(self.liberar.set)

    def test_subida_pausada_supera_el_plazo_de_conexion_y_llega_completa_una_vez(self) -> None:
        """Ya conectado, el par demora la lectura del recibo más que el plazo TCP/TLS."""
        self.preparar_receptor("subida-lenta")
        self.assertEqual(self.pedir(CUERPO), {})
        self.assertTrue(self.completo.is_set())
        self.assertEqual(self.plazos_conexion, [VENTANA_CORTA])
        self.registro.assert_not_called()

    def test_escritura_agotada_tras_las_cabeceras_del_cliente(self) -> None:
        """Un recibo atascado al enviar queda incierto y se atribuye al envío sin datos del intercambio."""
        self.preparar_receptor("envio-bloqueado")
        with self.assertRaises(cliente.ServidorSinRespuesta):
            self.pedir(CUERPO, escritura=VENTANA_CORTA)
        self.assertTrue(self.cabeceras.wait(VENTANA_LARGA))
        self.assertFalse(self.completo.is_set())
        self.registro.assert_called_once_with(
            "transporte-http", "sin-respuesta", servicio="autoridad", tramo="enviar-peticion"
        )

    def test_falta_de_cabeceras_despues_del_envio_completo(self) -> None:
        """El mismo error exterior ocurre cuando el cuerpo llegó, pero nadie devolvió las cabeceras."""
        self.preparar_receptor("sin-cabeceras")
        with self.assertRaises(cliente.ServidorSinRespuesta):
            self.pedir(b"{}", lectura=VENTANA_CORTA)
        self.assertTrue(self.completo.wait(VENTANA_LARGA))
        self.registro.assert_called_once_with(
            "transporte-http", "sin-respuesta", servicio="autoridad", tramo="esperar-cabeceras"
        )

    def test_plazo_de_fase_corta_la_subida_aunque_quede_tiempo_de_escritura(self) -> None:
        """La fase no se renueva al empezar el envío del cuerpo."""
        self.preparar_receptor("envio-bloqueado")
        with self.assertRaises(cliente.ServidorSinRespuesta):
            self.pedir(CUERPO, fase=VENTANA_CORTA)
        self.registro.assert_called_once_with(
            "transporte-http", "sin-respuesta", servicio="autoridad", tramo="enviar-peticion"
        )

    def test_cuerpo_de_respuesta_atrasado_con_estado_ya_recibido(self) -> None:
        """Un HTTP 200 incompleto se distingue de una demora al esperar las cabeceras."""
        self.preparar_receptor("sin-cuerpo")
        with self.assertRaises(cliente.ServidorSinRespuesta):
            self.pedir(b"{}", lectura=VENTANA_CORTA)
        self.registro.assert_called_once_with(
            "transporte-http", "sin-respuesta", servicio="autoridad", tramo="leer-cuerpo", http=200
        )

    def test_conexion_fallida_no_se_confunde_con_el_envio(self) -> None:
        """Un plazo anterior al envío conserva su propio tramo y sigue sin revelar la excepción del socket."""
        with (
            mock.patch.object(HTTPSConnection, "connect", side_effect=TimeoutError("informacion-privada")),
            self.assertRaises(cliente.ServidorSinRespuesta) as fallo,
        ):
            self.pedir(CUERPO)
        self.assertNotIn("informacion-privada", str(fallo.exception))
        self.registro.assert_called_once_with(
            "transporte-http", "sin-respuesta", servicio="autoridad", tramo="preparar-conexion"
        )
        self.assertIsNot(
            urllib3.PoolManager().pool_classes_by_scheme["https"], self.cliente._http.pool_classes_by_scheme["https"]
        )
