"""Los hallazgos de la auditoría del ritmo adaptativo, cada uno con la conducta que lo corrige.

A: una web caída no se repite. B: cada protesta sube al menos un escalón y, ya en el último, el servidor queda rendido
para el ciclo. 3: un Retry-After desbordado cuenta como ausente. 4: la espera de una redirección respeta `hasta`.
6: un aplazamiento compartido nunca pasa de 300 s. 7: el cerrojo del turno respeta `hasta` y el aplazamiento se
duerme fuera de él. 8: los reintentos de un servidor quedan acotados en el ciclo, los pida quien los pida.

Segunda pasada: 1, el servidor se rinde a la segunda protesta en el último escalón; 2, rendido con Retry-After, no
recibe nada hasta que vence; 3, el plazo agotado tras un salto ya enviado es `PlazoTrasRedireccion`.
"""

import contextlib
import fcntl
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from urllib.error import HTTPError, URLError

from plataforma_datos.comun import red
from plataforma_datos.comun.pruebas.servidor_simulado import RelojVirtual, Respuesta, ServidorSimulado, pausas_virtuales
from plataforma_datos.comun.ritmo_adaptativo import (
    MAX_REINTENTOS,
    TOPE_DE_ESPERA_S,
    TOPE_RETRY_AFTER_S,
    ULTIMO_ESCALON,
    IntentosDeLaPeticion,
    RitmoDelServidor,
    decidir_tras_la_falla,
    segundos_de_retry_after,
)
from plataforma_datos.comun.turnos_entre_procesos import TurnosEntreProcesos

RAIZ = Path(__file__).resolve().parents[3]
HOLGURA = 0.05
PLAZO_S = 10  # lo que le queda a la petición redirigida


def pedir(guion: list[Respuesta], peticiones: int) -> tuple[ServidorSimulado, RelojVirtual, red.PausasPorDominio]:
    """Hace `peticiones` peticiones a una ruta del servidor simulado; las fallas HTTP se dejan pasar.

    Returns:
        El servidor con lo que recibió, el reloj con lo esperado y las pausas con el ritmo final.
    """
    reloj = RelojVirtual()
    with ServidorSimulado({"/a": guion}).en_marcha() as servidor, pausas_virtuales(reloj) as pausas:
        for _ in range(peticiones):
            with contextlib.suppress(HTTPError, red.ServidorAplazado):
                red.descargar_url(servidor.url("/a"))
    return servidor, reloj, pausas


class HallazgoAWebCaida(unittest.TestCase):
    """Una web caída es un solo envío, sin espera ni cambio de escalón, como antes de la escalera."""

    def test_500_502_504_y_503_sin_retry_after_un_solo_envio(self) -> None:
        """Cada código de caída llega una vez al servidor y no se espera nada."""
        for codigo in (500, 502, 503, 504):
            with self.subTest(codigo=codigo):
                servidor, reloj, pausas = pedir([Respuesta(codigo)], 1)
                self.assertEqual([r.codigo for r in servidor.recibidas], [codigo])
                self.assertEqual(reloj.esperas, [])
                self.assertEqual(pausas.ritmo(servidor.url("/")).pausa, 0.5)

    def test_puerto_cerrado_un_solo_intento_sin_espera(self) -> None:
        """Sin conexión: el error de siempre, en el acto."""
        with socket.socket() as libre:
            libre.bind(("127.0.0.1", 0))
            puerto = libre.getsockname()[1]
        reloj = RelojVirtual()
        with pausas_virtuales(reloj), self.assertRaises(URLError):
            red.descargar_url(f"http://127.0.0.1:{puerto}/a")
        self.assertEqual(reloj.esperas, [])

    def test_la_decision_ante_una_caida_es_propagar(self) -> None:
        """Ninguna caída concede espera ni cambia el escalón."""
        for codigo in (None, 500, 502, 503, 504):
            with self.subTest(codigo=codigo):
                servidor = RitmoDelServidor()
                decision = decidir_tras_la_falla(servidor, IntentosDeLaPeticion(True), codigo, None)
                self.assertEqual((decision.espera, decision.motivo, servidor.escalon), (None, "web-caida", 0))


class HallazgoBProtestas(unittest.TestCase):
    """Cada protesta sube al menos un escalón; ya en el último, el servidor queda rendido para el ciclo."""

    def test_429_con_retry_after_0_o_1_permanente(self) -> None:
        """50 peticiones: 3 reintentos en la primera (1 → 1,5 → 2 s); la segunda rinde al servidor.

        Con Retry-After 0, cada petición siguiente sale una vez; con Retry-After 1, ninguna sale hasta que pasa ese
        segundo (la prueba no lo deja pasar): fallan sin enviar (ServidorAplazado).
        """
        for retry_after, envios in (("0", 4 + 1 + 48), ("1", 4 + 1)):
            with self.subTest(retry_after=retry_after):
                servidor, _, pausas = pedir([Respuesta(429, {"Retry-After": retry_after})], 50)
                ritmo = pausas.ritmo(servidor.url("/"))
                self.assertEqual(len(servidor.recibidas), envios)
                self.assertEqual((ritmo.escalon, ritmo.espera_acumulada_s), (ULTIMO_ESCALON, TOPE_DE_ESPERA_S))

    def test_la_espera_es_la_mayor_entre_retry_after_y_la_nueva_pausa(self) -> None:
        """Retry-After: 0 en un servidor nuevo: escalón de 1 s y se espera 1 s, no 0."""
        servidor = RitmoDelServidor()
        decision = decidir_tras_la_falla(servidor, IntentosDeLaPeticion(True), 429, 0.0)
        self.assertEqual((decision.espera, servidor.pausa), (1.0, 1.0))

    def test_403_permanente_no_reintenta_en_cada_peticion_nueva(self) -> None:
        """403 siempre: dos envíos en las dos primeras peticiones y uno en la tercera, que rinde al servidor.

        Rendido sin Retry-After queda aplazado el tope: las siete peticiones siguientes fallan sin enviarse.
        """
        servidor, _, pausas = pedir([Respuesta(403)], 10)
        self.assertEqual(len(servidor.recibidas), 2 + 2 + 1)
        self.assertEqual(pausas.ritmo(servidor.url("/")).espera_acumulada_s, TOPE_DE_ESPERA_S)

    def test_rendido_ninguna_falla_vuelve_a_esperar(self) -> None:
        """Ya en 2 s: la primera protesta se repite, la segunda rinde y desde entonces ninguna falla espera."""
        servidor = RitmoDelServidor(ULTIMO_ESCALON)
        motivos = [decidir_tras_la_falla(servidor, IntentosDeLaPeticion(True), 429, None).motivo for _ in range(3)]
        self.assertEqual(motivos, ["protesta", "rendido", "tope-de-espera"])


class Hallazgo3RetryAfterDesbordado(unittest.TestCase):
    """Una fecha con un año o una hora que no caben en un entero de C cuenta como ausente."""

    def test_desbordamiento(self) -> None:
        """Sin OverflowError: None."""
        for valor in ("Mon, 01 Jan 99999999999999999999 00:00:00 GMT", "Mon, 01 Jan 2026 99999999999999999999:00 GMT"):
            with self.subTest(valor=valor):
                self.assertIsNone(segundos_de_retry_after(valor))


class Hallazgo4RedireccionConPlazo(unittest.TestCase):
    """La espera del destino de una redirección respeta `hasta` y no anota código si no se envió nada."""

    def test_destino_aplazado_mas_alla_del_plazo(self) -> None:
        """El destino está aplazado 120 s y quedan 10: falla sin esperar, y el destino sin código anotado."""
        reloj = RelojVirtual()
        servidor = ServidorSimulado({"/b": [Respuesta()]})
        destino = servidor.url("/b").replace("127.0.0.1", "localhost")  # otro servidor para las pausas: otro nombre
        servidor.guiones["/r"] = [Respuesta(302, {"Location": destino})]
        with servidor.en_marcha() as s, pausas_virtuales(reloj) as pausas:
            pausas.ritmo(destino).aplazar(reloj.leer() + 120)
            with self.assertRaises(red.PlazoTrasRedireccion):
                red.descargar_url(s.url("/r"), hasta=time.monotonic() + PLAZO_S)
        self.assertTrue(all(espera < PLAZO_S for espera in reloj.esperas), reloj.esperas)
        self.assertEqual(pausas.registro.de("localhost").codigos, {})
        self.assertEqual([r.ruta for r in s.recibidas], ["/r"])


class Hallazgo6AplazamientoAcotado(unittest.TestCase):
    """Un `.ritmo` con un aplazamiento lejanísimo no hace esperar más de 300 s."""

    def test_un_millon_de_segundos_se_recorta(self) -> None:
        """La espera del turno se queda en TOPE_RETRY_AFTER_S, en el turno y en las pausas del proceso."""
        with tempfile.TemporaryDirectory() as carpeta:
            reloj = RelojVirtual()
            turnos = TurnosEntreProcesos(Path(carpeta), reloj.leer, reloj.dormir)
            turnos.archivo_del_ritmo("servidor.example").write_bytes(
                RitmoDelServidor(0, reloj.leer() + 1e6, 0.0).a_bytes()
            )
            pausas = red.PausasPorDominio(reloj.leer, reloj.dormir, turnos)
            with pausas.consulta("https://servidor.example/a"):
                pass
            with pausas.consulta("https://servidor.example/b"):
                pass
        self.assertLessEqual(sum(reloj.esperas), 2 * TOPE_RETRY_AFTER_S + 1)
        self.assertTrue(all(espera <= TOPE_RETRY_AFTER_S + HOLGURA for espera in reloj.esperas), reloj.esperas)


# Un hijo que toma el turno del servidor, avisa y se queda dentro hasta que lo matan.
DENTRO_DEL_TURNO = """
import sys, time
from pathlib import Path
from plataforma_datos.comun.turnos_entre_procesos import TurnosEntreProcesos
with TurnosEntreProcesos(Path(sys.argv[1])).turno("servidor.example", 0.0):
    Path(sys.argv[2]).write_text("dentro")
    time.sleep(60)
"""


class Hallazgo7CerrojoConPlazo(unittest.TestCase):
    """Esperar el cerrojo no pasa de `hasta`, y el aplazamiento se duerme con el cerrojo suelto."""

    def setUp(self) -> None:
        """Una carpeta de turnos propia."""
        temporal = tempfile.TemporaryDirectory()
        self.addCleanup(temporal.cleanup)
        self.carpeta = Path(temporal.name)

    def test_otro_proceso_con_el_cerrojo_no_retiene_mas_alla_del_plazo(self) -> None:
        """Un hijo retiene el turno: con 0,5 s de plazo, PlazoSinEnvio en menos de 3 s."""
        dentro = self.carpeta / "dentro"
        hijo = subprocess.Popen([sys.executable, "-c", DENTRO_DEL_TURNO, str(self.carpeta), str(dentro)], cwd=RAIZ)
        self.addCleanup(hijo.wait)
        self.addCleanup(hijo.kill)
        limite = time.monotonic() + 30
        while not dentro.exists() and time.monotonic() < limite:
            time.sleep(0.01)
        resultado: list[BaseException] = []

        def tomar() -> None:
            try:
                with TurnosEntreProcesos(self.carpeta).turno("servidor.example", 0.0, hasta=time.monotonic() + 0.5):
                    pass
            except red.PlazoSinEnvio as error:
                resultado.append(error)

        hilo = threading.Thread(target=tomar, daemon=True)
        hilo.start()
        hilo.join(3)
        seguia_esperando = hilo.is_alive()
        hijo.kill()
        hilo.join(10)
        self.assertFalse(seguia_esperando, "el turno siguió esperando el cerrojo pasado el plazo")
        self.assertEqual(len(resultado), 1)

    def test_el_aplazamiento_se_duerme_con_el_cerrojo_suelto(self) -> None:
        """Mientras el turno espera un aplazamiento, otro descriptor puede tomar el cerrojo."""
        reloj, libre = [100.0], []
        archivo = TurnosEntreProcesos(self.carpeta).archivo("servidor.example")

        def dormir(segundos: float) -> None:
            """Mira si el cerrojo está libre y adelanta el reloj."""
            descriptor = os.open(archivo, os.O_RDWR)
            try:
                fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
                libre.append(True)
            except BlockingIOError:
                libre.append(False)
            finally:
                os.close(descriptor)
            reloj[0] += segundos

        turnos = TurnosEntreProcesos(self.carpeta, lambda: reloj[0], dormir)
        archivo.write_bytes(b"")
        turnos.archivo_del_ritmo("servidor.example").write_bytes(RitmoDelServidor(0, 130.0, 0.0).a_bytes())
        with turnos.turno("servidor.example", 0.0):
            pass
        self.assertEqual(libre, [True])


class Hallazgo8ReintentosAcotadosPorServidor(unittest.TestCase):
    """Cada reintento concedido sube un escalón: como mucho tres por servidor y ciclo, aunque otro bucle insista."""

    def test_un_bucle_externo_que_insiste_no_multiplica_los_reintentos(self) -> None:
        """Como el bucle de ESCO: 20 peticiones con protestas de todo tipo; nunca más de 3 reintentos en total."""
        servidor, concedidas = RitmoDelServidor(), []
        for numero in range(20):
            intentos = IntentosDeLaPeticion(True)
            for codigo, retry_after in ((429, None), (403, None), (503, 1.0), (429, 0.0)):
                decision = decidir_tras_la_falla(servidor, intentos, codigo, retry_after)
                if decision.espera is None:
                    break
                concedidas.append((numero, decision.espera))
        self.assertLessEqual(len(concedidas), MAX_REINTENTOS)
        self.assertLessEqual(sum(espera for _, espera in concedidas), TOPE_DE_ESPERA_S)


class SegundaPasada1RendidoALaSegundaProtesta(unittest.TestCase):
    """El servidor queda rendido a la segunda protesta ya en el último escalón, no a la primera."""

    def test_una_protesta_suelta_en_el_ultimo_escalon_se_repite(self) -> None:
        """503 con Retry-After 3, seis 200 y un 429: la petición del 429 se repite y sale bien; ninguna falla."""
        guion = [Respuesta(503, {"Retry-After": "3"}), *[Respuesta()] * 6, Respuesta(429), Respuesta()]
        servidor, _, pausas = pedir(guion, 8)
        self.assertEqual([r.codigo for r in servidor.recibidas], [503, *[200] * 6, 429, 200, 200])
        self.assertEqual(pausas.registro.de("127.0.0.1").sin_reintento, {})

    def test_la_segunda_protesta_arriba_rinde(self) -> None:
        """Ya en 2 s: la primera protesta se repite; la segunda rinde al servidor."""
        servidor = RitmoDelServidor(ULTIMO_ESCALON)
        primera = decidir_tras_la_falla(servidor, IntentosDeLaPeticion(True), 429, None)
        segunda = decidir_tras_la_falla(servidor, IntentosDeLaPeticion(True), 429, None)
        self.assertEqual((primera.espera, primera.motivo), (4.0, "protesta"))
        self.assertEqual((segunda.espera, segunda.motivo), (None, "rendido"))

    def test_tres_reintentos_por_servidor_y_ciclo(self) -> None:
        """Peticiones sueltas con una protesta cada una: tras tres reintentos concedidos, ninguno más."""
        servidor, concedidas = RitmoDelServidor(), 0
        for _ in range(6):
            concedidas += decidir_tras_la_falla(servidor, IntentosDeLaPeticion(True), 503, 1.0).espera is not None
            servidor.protestas_arriba = 0  # solo cuenta el tope de reintentos, no la rendición
        self.assertEqual(concedidas, MAX_REINTENTOS)


class SegundaPasada2RendidoRespetaSuRetryAfter(unittest.TestCase):
    """Rendido con un Retry-After, el servidor no recibe nada hasta que vence: la petición falla sin enviar."""

    def test_429_con_retry_after_120_permanente(self) -> None:
        """Cinco peticiones: tres envíos en la primera (120 s, 120 s, rendido) y las otras cuatro fallan sin enviar."""
        reloj, fallas = RelojVirtual(), []
        servidor = ServidorSimulado({"/a": [Respuesta(429, {"Retry-After": "120"})]})
        with servidor.en_marcha(), pausas_virtuales(reloj) as pausas:
            for _ in range(5):
                try:
                    red.descargar_url(servidor.url("/a"))
                except URLError as error:
                    fallas.append(error)
        self.assertEqual(len(servidor.recibidas), 3)
        self.assertEqual(len(reloj.esperas), 2)
        self.assertTrue(all(abs(espera - 120) < HOLGURA for espera in reloj.esperas), reloj.esperas)
        self.assertIsInstance(fallas[0], HTTPError)
        self.assertTrue(all(isinstance(f, red.ServidorAplazado) and not isinstance(f, HTTPError) for f in fallas[1:]))
        self.assertEqual(pausas.registro.de("127.0.0.1").sin_reintento["servidor-aplazado"], 4)

    def test_otro_proceso_tampoco_envia_mientras_no_vence(self) -> None:
        """El aplazamiento del servidor rendido se comparte: el otro proceso falla sin esperar."""
        with tempfile.TemporaryDirectory() as carpeta:
            reloj = RelojVirtual()
            uno = red.PausasPorDominio(
                reloj.leer, reloj.dormir, TurnosEntreProcesos(Path(carpeta), reloj.leer, reloj.dormir)
            )
            otro = red.PausasPorDominio(
                reloj.leer, reloj.dormir, TurnosEntreProcesos(Path(carpeta), reloj.leer, reloj.dormir)
            )
            url = "https://servidor.example/a"
            with uno.consulta(url):
                uno.ritmo(url).escalon, uno.ritmo(url).protestas_arriba = ULTIMO_ESCALON, 1
                self.assertIsNone(uno.decidir(429, 120.0, IntentosDeLaPeticion(True), None))
            with self.assertRaises(red.ServidorAplazado), otro.consulta(url):
                pass
        self.assertEqual(reloj.esperas, [])


class SegundaPasada3PlazoTrasRedireccion(unittest.TestCase):
    """Con el primer salto ya enviado, el plazo agotado no es `PlazoSinEnvio`, sino `PlazoTrasRedireccion`."""

    def test_el_destino_aplazado_tras_el_primer_salto(self) -> None:
        """Un TimeoutError que los `except PlazoSinEnvio` (contraste, FUNDAE) no capturan, como en c96eb93e."""
        reloj = RelojVirtual()
        servidor = ServidorSimulado({"/b": [Respuesta()]})
        destino = servidor.url("/b").replace("127.0.0.1", "localhost")
        servidor.guiones["/r"] = [Respuesta(302, {"Location": destino})]
        with servidor.en_marcha() as s, pausas_virtuales(reloj) as pausas:
            pausas.ritmo(destino).aplazar(reloj.leer() + 120)
            with self.assertRaises(TimeoutError) as error:
                red.descargar_url(s.url("/r"), hasta=time.monotonic() + PLAZO_S)
        self.assertIsInstance(error.exception, red.PlazoTrasRedireccion)
        self.assertNotIsInstance(error.exception, red.PlazoSinEnvio)
        self.assertEqual([r.ruta for r in s.recibidas], ["/r"])


class ClientesPropiosConPausaFija(unittest.TestCase):
    """R2, GitHub y el Worker (`red.turno_por_dominio`) conservan la pausa fija de 2 s, sin la escalera."""

    def test_dos_turnos_seguidos_quedan_a_dos_segundos(self) -> None:
        """Dos envíos al mismo servidor por el turno público: 2 s entre uno y otro, no 0,5 s."""
        reloj = RelojVirtual()
        with pausas_virtuales(reloj) as pausas:
            for _ in range(2):
                with red.turno_por_dominio("https://almacen.example/objeto"):
                    pass
        self.assertEqual(len(reloj.esperas), 1)
        self.assertAlmostEqual(reloj.esperas[0], red.PAUSA_MAXIMA_S, delta=HOLGURA)
        self.assertNotIn("almacen.example", pausas.registro.servidores)


if __name__ == "__main__":
    unittest.main()
