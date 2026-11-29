"""Un servidor HTTP local (127.0.0.1) con un guion de respuestas por ruta, y un reloj virtual para las pausas de red.

El servidor responde, a cada ruta, las respuestas de su guion en orden y repite la última cuando se acaban: así una
prueba pide «429 y luego 200» o «500 siempre». El reloj virtual sigue a `time.monotonic` y solo adelanta cuando se le
pide dormir: el plazo `hasta` de `red.descargar_url`, que se mide con el reloj real, sigue siendo comparable.
"""

import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

from plataforma_datos.comun import red


@dataclass(frozen=True)
class Respuesta:
    """Una respuesta del guion: código, cabeceras, cuerpo y segundos reales de retraso antes de responder."""

    codigo: int = 200
    cabeceras: dict[str, str] = field(default_factory=dict)
    cuerpo: bytes = b"datos"
    retraso_s: float = 0.0


@dataclass
class Recibida:
    """Una petición que llegó al servidor: su método, su ruta, lo que respondió y la pausa del servidor al enviarla."""

    metodo: str
    ruta: str
    codigo: int
    pausa_s: float


class ServidorSimulado:
    """El servidor local con su guion por ruta y el registro de lo que recibió."""

    def __init__(self, guiones: dict[str, list[Respuesta]]) -> None:
        self.guiones = {ruta: list(respuestas) for ruta, respuestas in guiones.items()}
        self.recibidas: list[Recibida] = []
        self._cerrojo = threading.Lock()
        servidor = self

        class Manejador(BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                servidor.responder(self, "GET")

            def do_POST(self) -> None:
                self.rfile.read(int(self.headers.get("Content-Length", "0")))
                servidor.responder(self, "POST")

            def log_message(self, *_argumentos: object) -> None:
                return

        self._http = ThreadingHTTPServer(("127.0.0.1", 0), Manejador)
        self.base = f"http://127.0.0.1:{self._http.server_address[1]}"

    def responder(self, manejador: BaseHTTPRequestHandler, metodo: str) -> None:
        """Responde la siguiente respuesta del guion de la ruta y anota la petición."""
        ruta = manejador.path
        with self._cerrojo:
            guion = self.guiones[ruta]
            respuesta = guion.pop(0) if len(guion) > 1 else guion[0]
            pausa = red.PAUSAS.ritmo(self.base + ruta).pausa
            self.recibidas.append(Recibida(metodo, ruta, respuesta.codigo, pausa))
        if respuesta.retraso_s:
            time.sleep(respuesta.retraso_s)
        manejador.send_response(respuesta.codigo)
        for nombre, valor in respuesta.cabeceras.items():
            manejador.send_header(nombre, valor)
        manejador.send_header("Content-Type", "text/plain")
        manejador.send_header("Content-Length", str(len(respuesta.cuerpo)))
        manejador.end_headers()
        manejador.wfile.write(respuesta.cuerpo)

    def url(self, ruta: str) -> str:
        """La dirección completa de una ruta del guion.

        Returns:
            La URL en 127.0.0.1.
        """
        return self.base + ruta

    @contextmanager
    def en_marcha(self) -> Iterator["ServidorSimulado"]:
        """Atiende peticiones en un hilo mientras dura el bloque y se cierra al salir.

        Yields:
            El propio servidor.
        """
        hilo = threading.Thread(target=self._http.serve_forever, daemon=True)
        hilo.start()
        try:
            yield self
        finally:
            self._http.shutdown()
            self._http.server_close()
            hilo.join()


class RelojVirtual:
    """Un reloj que sigue a `time.monotonic` y adelanta lo que se le pide dormir, sin esperar de verdad."""

    def __init__(self) -> None:
        self.adelanto = 0.0
        self.esperas: list[float] = []
        self.al_dormir: Callable[[float], None] = lambda _segundos: None

    def leer(self) -> float:
        """La hora virtual.

        Returns:
            `time.monotonic` más lo dormido.
        """
        return time.monotonic() + self.adelanto

    def dormir(self, segundos: float) -> None:
        """Anota la espera y adelanta el reloj."""
        self.esperas.append(segundos)
        self.adelanto += segundos
        self.al_dormir(segundos)


@contextmanager
def pausas_virtuales(reloj: RelojVirtual, turnos: object = None) -> Iterator[red.PausasPorDominio]:
    """Sustituye las pausas de red por unas con el reloj virtual y una identidad genérica fija.

    Yields:
        Las pausas que usan las descargas mientras dura el bloque.
    """
    pausas = red.PausasPorDominio(reloj.leer, reloj.dormir, turnos=turnos)
    with (
        mock.patch.object(red, "PAUSAS", pausas),
        mock.patch.object(red.perfil_web, "leer_perfil", return_value=red.perfil_web.perfil_chrome()),
    ):
        yield pausas
