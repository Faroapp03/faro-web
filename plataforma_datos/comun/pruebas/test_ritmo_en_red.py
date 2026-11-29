"""La escalera de pausas en `red.descargar_url`, contra un servidor HTTP local (127.0.0.1) con un guion de respuestas.

Las esperas son virtuales (servidor_simulado.RelojVirtual): se miden sin esperar de verdad.
"""

import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError, URLError

from plataforma_datos.comun import red, ritmo_adaptativo
from plataforma_datos.comun.pruebas.servidor_simulado import RelojVirtual, Respuesta, ServidorSimulado, pausas_virtuales
from plataforma_datos.comun.ritmo_adaptativo import IntentosDeLaPeticion, resumir_registros
from plataforma_datos.comun.turnos_entre_procesos import VARIABLE, TurnosEntreProcesos

RAIZ = Path(__file__).resolve().parents[3]
HOLGURA = 0.05  # segundos reales que pasan entre dos lecturas del reloj virtual
OK = Respuesta()
LENTA = Respuesta(retraso_s=0.3)


def con_retry_after(codigo: int, segundos: int) -> Respuesta:
    """Una protesta con su Retry-After.

    Returns:
        La respuesta del guion.
    """
    return Respuesta(codigo, {"Retry-After": str(segundos)})


class PruebaRitmoEnRed(unittest.TestCase):
    """Cada respuesta del servidor tiene su efecto en la pausa, en la espera y en los reintentos."""

    def setUp(self) -> None:
        """Un reloj virtual para las pausas de red."""
        self.reloj = RelojVirtual()

    def pedir(self, guiones: dict[str, list[Respuesta]], rutas: list[str], **opciones: object) -> ServidorSimulado:
        """Pide cada ruta una vez al servidor simulado; las fallas que se propagan quedan en `self.fallas`.

        Returns:
            El servidor, con lo que recibió.
        """
        self.fallas: list[OSError] = []
        with ServidorSimulado(guiones).en_marcha() as servidor, pausas_virtuales(self.reloj) as pausas:
            for ruta in rutas:
                try:
                    red.descargar_url(servidor.url(ruta), **opciones)
                except (HTTPError, URLError) as error:
                    self.fallas.append(error)
            self.pausas = pausas
            self.servidor = servidor
        return servidor

    def codigos(self) -> list[int]:
        """Los códigos que respondió el servidor, en orden.

        Returns:
            Uno por petición recibida.
        """
        return [recibida.codigo for recibida in self.servidor.recibidas]

    def assertEsperas(self, esperadas: list[float]) -> None:  # noqa: N802 - estilo de unittest
        """Las esperas virtuales, con la holgura de los segundos reales entre dos lecturas del reloj."""
        self.assertEqual(len(self.reloj.esperas), len(esperadas), self.reloj.esperas)
        for medida, esperada in zip(self.reloj.esperas, esperadas, strict=True):
            self.assertAlmostEqual(medida, esperada, delta=HOLGURA)

    def pausa_final(self) -> float:
        """La pausa del servidor simulado al terminar.

        Returns:
            Sus segundos.
        """
        return self.pausas.ritmo(self.servidor.url("/")).pausa

    def test_todo_bien_nunca_sube_y_sin_bajada_se_queda_en_medio_segundo(self) -> None:
        """Tres 200 seguidos: medio segundo entre ellos, sin subir; con la mínima en la de partida, ahí se queda."""
        self.pedir({"/a": [OK]}, ["/a"] * 3)
        self.assertEqual(self.codigos(), [200] * 3)
        self.assertEsperas([0.5, 0.5])
        self.assertEqual(self.pausa_final(), ritmo_adaptativo.BAJADA_S[0])  # la tercera correcta ya baja un paso
        self.reloj = RelojVirtual()
        with mock.patch.object(ritmo_adaptativo, "BAJADA_S", ritmo_adaptativo.pasos_de_la_bajada(0.5, 0.5)):
            self.pedir({"/a": [OK]}, ["/a"] * 7)
            self.assertEsperas([0.5] * 6)
            self.assertEqual(self.pausa_final(), 0.5)

    def test_respuestas_lentas_no_cambian_la_pausa(self) -> None:
        """Seis respuestas, la última muy lenta: la latencia no es una señal; acaba igual que con seis rápidas."""
        self.pedir({"/a": [Respuesta(retraso_s=0.02)] * 6}, ["/a"] * 6)
        rapidas = self.pausa_final()
        self.reloj = RelojVirtual()
        self.pedir({"/a": [Respuesta(retraso_s=0.02)] * 5 + [LENTA]}, ["/a"] * 6)
        self.assertEqual(self.pausa_final(), rapidas)
        self.assertEqual(rapidas, ritmo_adaptativo.PAUSA_MINIMA_S)
        self.assertEqual(self.fallas, [])

    def test_429_sin_retry_after_sube_un_escalon_espera_el_doble_y_repite(self) -> None:
        """429 y luego 200: la misma petición se repite tras 2 s, ya en 1 s."""
        self.pedir({"/a": [Respuesta(429), OK]}, ["/a"])
        self.assertEqual(self.codigos(), [429, 200])
        self.assertEsperas([2.0])
        self.assertEqual(self.pausa_final(), 1.0)
        self.assertEqual(self.fallas, [])

    def test_429_con_retry_after_espera_lo_que_pide(self) -> None:
        """Retry-After: 1 lleva al escalón de 1 s y se espera 1 s."""
        self.pedir({"/a": [con_retry_after(429, 1), OK]}, ["/a"])
        self.assertEqual(self.codigos(), [429, 200])
        self.assertEsperas([1.0])
        self.assertEqual(self.pausa_final(), 1.0)

    def test_503_con_retry_after_es_protesta(self) -> None:
        """Retry-After: 120 lleva al último escalón y se esperan 120 s."""
        self.pedir({"/a": [con_retry_after(503, 120), OK]}, ["/a"])
        self.assertEqual(self.codigos(), [503, 200])
        self.assertEsperas([120.0])
        self.assertEqual(self.pausa_final(), 2.0)

    def test_503_sin_retry_after_es_web_caida(self) -> None:
        """Sin Retry-After la pausa no cambia y la falla se propaga sin repetir."""
        self.pedir({"/a": [Respuesta(503), OK]}, ["/a"])
        self.assertEqual(self.codigos(), [503])
        self.assertEsperas([])
        self.assertEqual(self.pausa_final(), 0.5)

    def test_403_dos_veces_falla_sin_insistir(self) -> None:
        """Un 403 se repite una vez, ya en 1 s; el segundo se propaga y, como señal del servidor, sube otro escalón."""
        self.pedir({"/a": [Respuesta(403)]}, ["/a"])
        self.assertEqual(self.codigos(), [403, 403])
        self.assertEqual([r.pausa_s for r in self.servidor.recibidas], [0.5, 1.0])
        self.assertEsperas([2.0])
        self.assertEqual([falla.code for falla in self.fallas], [403])
        self.assertEqual(self.pausa_final(), 1.5)

    def test_500_un_solo_envio_y_se_propaga(self) -> None:
        """Web caída: ni reintento ni espera, la pausa intacta y el error de siempre."""
        self.pedir({"/a": [Respuesta(500)]}, ["/a"])
        self.assertEqual(self.codigos(), [500])
        self.assertEsperas([])
        self.assertEqual([falla.code for falla in self.fallas], [500])
        self.assertEqual(self.pausa_final(), 0.5)

    def test_404_ni_se_repite_ni_cambia_la_pausa(self) -> None:
        """Una respuesta definitiva se propaga en el acto."""
        self.pedir({"/a": [Respuesta(404)]}, ["/a"])
        self.assertEqual(self.codigos(), [404])
        self.assertEsperas([])
        self.assertEqual(self.pausa_final(), 0.5)

    def test_como_mucho_tres_reintentos_por_peticion(self) -> None:
        """429 permanente: cuatro envíos (uno y tres reintentos) y el error se propaga."""
        self.pedir({"/a": [Respuesta(429)]}, ["/a"])
        self.assertEqual(self.codigos(), [429] * 4)
        self.assertEsperas([2.0, 3.0, 4.0])
        self.assertEqual(self.pausa_final(), 2.0)
        self.assertEqual(len(self.fallas), 1)

    def test_el_tope_de_espera_del_servidor_corta_las_peticiones_siguientes(self) -> None:
        """429 con Retry-After: 300 siempre: dos esperas de 300 s agotan los 600 s y el servidor queda rendido.

        La segunda petición falla sin enviar mientras no vencen esos 300 s.
        """
        self.pedir({"/a": [con_retry_after(429, 300)]}, ["/a", "/a"])
        self.assertEqual(self.codigos(), [429] * 3)
        self.assertEsperas([300.0, 300.0])
        self.assertIsInstance(self.fallas[1], red.ServidorAplazado)
        registro = self.pausas.registro.como_json(self.pausas._ritmos)["127.0.0.1"]
        self.assertEqual(registro["sin_reintento"], {"servidor-aplazado": 1, "tope-de-espera": 1})

    def test_ninguna_espera_pasa_del_plazo(self) -> None:
        """Con 5 s de plazo, un Retry-After de 60 s no se espera: la falla se propaga al momento."""
        self.pedir({"/a": [con_retry_after(429, 60), OK]}, ["/a"], hasta=time.monotonic() + 5)
        self.assertEqual(self.codigos(), [429])
        self.assertEsperas([])
        self.assertEqual(self.pausa_final(), 2.0)

    def test_el_plazo_admite_la_espera_que_cabe(self) -> None:
        """Con 10 s de plazo, los 2 s de un 429 sin Retry-After sí caben."""
        self.pedir({"/a": [Respuesta(429), OK]}, ["/a"], hasta=time.monotonic() + 10)
        self.assertEqual(self.codigos(), [429, 200])

    def test_un_post_no_se_repite(self) -> None:
        """El POST recibe 429: sube el escalón, pero el envío no se repite."""
        self.pedir({"/a": [Respuesta(429), OK]}, ["/a"], cuerpo=b"{}")
        self.assertEqual([(r.metodo, r.codigo) for r in self.servidor.recibidas], [("POST", 429)])
        self.assertEqual(self.pausa_final(), 1.0)

    def test_sin_conexion_es_web_caida(self) -> None:
        """Un puerto sin servidor: el error de conexión de siempre, en el acto."""
        with socket.socket() as libre:
            libre.bind(("127.0.0.1", 0))
            puerto = libre.getsockname()[1]
        with pausas_virtuales(self.reloj), self.assertRaises(URLError) as error:
            red.descargar_url(f"http://127.0.0.1:{puerto}/a")
        self.assertIsInstance(error.exception.reason, ConnectionRefusedError)
        self.assertEsperas([])

    def test_el_registro_cuenta_peticiones_codigos_reintentos_y_esperas(self) -> None:
        """Una petición con 429 y otra con 404: tres envíos, sus códigos, un reintento y lo esperado."""
        self.pedir({"/a": [Respuesta(429), OK], "/b": [Respuesta(404)]}, ["/a", "/b"])
        registro = self.pausas.registro.como_json(self.pausas._ritmos)["127.0.0.1"]
        self.assertEqual(
            {clave: valor for clave, valor in registro.items() if clave != "segundos_esperados"},
            {
                "peticiones": 3,
                "codigos": {"200": 1, "404": 1, "429": 1},
                "reintentos": 1,
                "esperas": 2,
                "escalon_minimo_s": 0.5,
                "escalon_final_s": 1.0,
                "protestas": 1,
                "retry_after_s": [],
                "sin_reintento": {},
                "rendido": False,
                "aplazado": False,
            },
        )
        self.assertAlmostEqual(registro["segundos_esperados"], 2.0 + 1.0, delta=2 * HOLGURA)


# Un proceso hijo con la carpeta de turnos del ciclo: recibe 429 con Retry-After: 1 y luego 200, con esperas reales.
HIJO = """
import sys
from unittest import mock
from plataforma_datos.comun import red
with mock.patch.object(red.perfil_web, "leer_perfil", return_value=red.perfil_web.perfil_chrome()):
    red.descargar_url(sys.argv[1])
"""


class PruebaRitmoEntreProcesos(unittest.TestCase):
    """El escalón y el registro se comparten en la carpeta de turnos del ciclo."""

    def setUp(self) -> None:
        """Una carpeta de turnos propia, con un espacio en la ruta."""
        temporal = tempfile.TemporaryDirectory()
        self.addCleanup(temporal.cleanup)
        self.carpeta = Path(temporal.name) / "turnos del ciclo"
        self.carpeta.mkdir()

    def test_la_protesta_que_recibe_un_proceso_frena_a_otro(self) -> None:
        """Un proceso hijo recibe 429; otro, que aún no había consultado ese servidor, empieza ya en 1 s."""
        guion = {"/a": [con_retry_after(429, 1), OK], "/b": [OK]}
        with ServidorSimulado(guion).en_marcha() as servidor:
            entorno = {**os.environ, VARIABLE: str(self.carpeta)}
            hijo = subprocess.run(
                [sys.executable, "-c", HIJO, servidor.url("/a")], cwd=RAIZ, env=entorno, capture_output=True, timeout=60
            )
            self.assertEqual(hijo.returncode, 0, hijo.stderr)
            reloj = RelojVirtual()
            turnos = TurnosEntreProcesos(self.carpeta, reloj.leer, reloj.dormir)
            with pausas_virtuales(reloj, turnos) as pausas:
                red.descargar_url(servidor.url("/b"))
        self.assertEqual([(r.ruta, r.codigo) for r in servidor.recibidas][-1], ("/b", 200))
        self.assertEqual(servidor.recibidas[-1].pausa_s, 1.0)  # la del hijo, leída del archivo compartido
        self.assertEqual(pausas.ritmo(servidor.url("/b")).pausa, 1.0)
        resumen = resumir_registros(self.carpeta)["127.0.0.1"]
        self.assertEqual((resumen["peticiones"], resumen["reintentos"]), (3, 1))
        self.assertEqual(resumen["codigos"], {"200": 2, "429": 1})

    def test_el_aplazamiento_de_un_proceso_lo_respeta_el_otro(self) -> None:
        """Si un proceso aplaza el servidor 120 s por un 503, el otro tampoco le envía nada antes."""
        reloj = RelojVirtual()
        uno = red.PausasPorDominio(
            reloj.leer, reloj.dormir, TurnosEntreProcesos(self.carpeta, reloj.leer, reloj.dormir)
        )
        otro = red.PausasPorDominio(
            reloj.leer, reloj.dormir, TurnosEntreProcesos(self.carpeta, reloj.leer, reloj.dormir)
        )
        url = "https://servidor.example/a"
        with uno.consulta(url):
            self.assertEqual(uno.decidir(503, 120.0, IntentosDeLaPeticion(reintentable=True), None), 120.0)
        with otro.consulta(url):
            pass
        self.assertEqual(len(reloj.esperas), 1)
        self.assertAlmostEqual(reloj.esperas[0], 120.0, delta=HOLGURA)
        self.assertEqual(otro.ritmo(url).pausa, 2.0)
        self.assertEqual(
            json.loads(TurnosEntreProcesos(self.carpeta).archivo_del_ritmo("servidor.example").read_bytes())["escalon"],
            3,
        )

    def test_el_plazo_corta_tambien_la_espera_del_turno_compartido(self) -> None:
        """Con el servidor aplazado por otro proceso más allá del plazo, la consulta no espera: PlazoSinEnvio."""
        reloj = RelojVirtual()
        uno = red.PausasPorDominio(
            reloj.leer, reloj.dormir, TurnosEntreProcesos(self.carpeta, reloj.leer, reloj.dormir)
        )
        otro = red.PausasPorDominio(
            reloj.leer, reloj.dormir, TurnosEntreProcesos(self.carpeta, reloj.leer, reloj.dormir)
        )
        url = "https://servidor.example/a"
        with uno.consulta(url):
            uno.decidir(429, 300.0, IntentosDeLaPeticion(reintentable=True), None)
        with self.assertRaises(red.PlazoSinEnvio), otro.consulta(url, hasta=reloj.leer() + 10):
            pass
        self.assertEqual(reloj.esperas, [])


if __name__ == "__main__":
    unittest.main()
