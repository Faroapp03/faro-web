"""La bajada del ritmo por debajo de la pausa de partida: quién baja, cuándo deja de bajar y dónde se fija el mínimo.

Las pruebas de la clase del servidor no abren conexiones; las de red usan el servidor local (127.0.0.1) con guion y un
reloj virtual (servidor_simulado), como las de la escalera.
"""

import re
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError

from plataforma_datos.comun import red, ritmo_adaptativo
from plataforma_datos.comun.nucleo import FormatoInesperado
from plataforma_datos.comun.pruebas.servidor_simulado import RelojVirtual, Respuesta, ServidorSimulado, pausas_virtuales
from plataforma_datos.comun.ritmo_adaptativo import (
    BAJADA_S,
    CORRECTAS_PARA_BAJAR,
    ESCALERA_S,
    PAUSA_MINIMA_S,
    PRIMER_ESCALON,
    ULTIMO_ESCALON,
    IntentosDeLaPeticion,
    RitmoDelServidor,
    decidir_tras_la_falla,
    pasos_de_la_bajada,
)
from plataforma_datos.comun.turnos_entre_procesos import TurnosEntreProcesos
from plataforma_datos.orquestacion import comparar_ciclos

RAIZ = Path(__file__).resolve().parents[3]
HOLGURA = 0.05  # segundos reales que pasan entre dos lecturas del reloj virtual
PARTIDA = ESCALERA_S[PRIMER_ESCALON]
OK = Respuesta()
A = "https://a.example/datos"
B = "https://b.example/datos"


def bajado_del_todo() -> RitmoDelServidor:
    """Un servidor que ha respondido bien hasta llegar a la pausa mínima.

    Returns:
        Su ritmo, en el primer escalón y con todos los pasos bajados.
    """
    ritmo = RitmoDelServidor()
    for _ in range(CORRECTAS_PARA_BAJAR * len(BAJADA_S)):
        ritmo.acreditar_respuesta_correcta()
    return ritmo


class UnSoloMinimo(unittest.TestCase):
    """El mínimo se escribe una vez y de él salen los pasos de la bajada y el control de pausas."""

    def test_red_y_el_control_de_pausas_usan_la_constante_del_ritmo(self) -> None:
        """Ni `red` ni `comparar_ciclos` tienen un mínimo propio, y la bajada acaba exactamente en él."""
        self.assertIs(red.PAUSA_MINIMA_S, ritmo_adaptativo.PAUSA_MINIMA_S)
        self.assertIs(comparar_ciclos.PAUSA_MINIMA_S, ritmo_adaptativo.PAUSA_MINIMA_S)
        self.assertEqual(BAJADA_S, pasos_de_la_bajada(PAUSA_MINIMA_S, PARTIDA))
        self.assertEqual(min((PARTIDA, *BAJADA_S)), PAUSA_MINIMA_S)
        self.assertEqual(red.PAUSA_DE_PARTIDA_S, PARTIDA)

    def test_ningun_otro_modulo_define_un_minimo(self) -> None:
        """Fuera de ritmo_adaptativo ningún módulo del producto asigna una constante de pausa mínima."""
        asignacion = re.compile(r"^\s*PAUSA_MINIMA\w*\s*(:[^=]+)?=", re.MULTILINE)
        definen = sorted(
            ruta.relative_to(RAIZ).as_posix()
            for ruta in (RAIZ / "plataforma_datos").rglob("*.py")
            if "pruebas" not in ruta.parts and asignacion.search(ruta.read_text(encoding="utf-8"))
        )
        self.assertEqual(definen, ["plataforma_datos/comun/ritmo_adaptativo.py"])

    def test_los_pasos_salen_de_la_minima(self) -> None:
        """Las intermedias solo se usan si caen entre la mínima y la de partida; con la de partida no hay bajada."""
        self.assertEqual(pasos_de_la_bajada(0.2, 0.5), (0.3, 0.2))
        self.assertEqual(pasos_de_la_bajada(0.25, 0.5), (0.3, 0.25))
        self.assertEqual(pasos_de_la_bajada(0.3, 0.5), (0.3,))
        self.assertEqual(pasos_de_la_bajada(0.4, 0.5), (0.4,))
        self.assertEqual(pasos_de_la_bajada(0.5, 0.5), ())
        for invalida in (0.0, -0.2, 0.51, 2.0):
            with self.subTest(minima=invalida), self.assertRaises(ValueError):
                pasos_de_la_bajada(invalida, 0.5)


class BajadaDelServidor(unittest.TestCase):
    """El ritmo de un servidor: baja con respuestas correctas seguidas y una protesta lo saca de la bajada."""

    def test_baja_un_paso_cada_tres_correctas_y_no_pasa_de_la_minima(self) -> None:
        """0,5 → 0,3 a la tercera correcta, 0,2 a la sexta y ahí se queda."""
        ritmo = RitmoDelServidor()
        pausas = []
        for _ in range(12):
            ritmo.acreditar_respuesta_correcta()
            pausas.append(ritmo.pausa)
        self.assertEqual(pausas, [0.5, 0.5, 0.3, 0.3, 0.3, *[0.2] * 7])
        self.assertEqual((ritmo.escalon, min(pausas)), (PRIMER_ESCALON, PAUSA_MINIMA_S))

    def test_otra_respuesta_corta_la_racha(self) -> None:
        """Dos correctas, un corte y otras dos no bajan: hacen falta tres seguidas."""
        ritmo = RitmoDelServidor()
        for _ in range(2):
            ritmo.acreditar_respuesta_correcta()
        ritmo.cortar_racha()
        for _ in range(2):
            ritmo.acreditar_respuesta_correcta()
        self.assertEqual(ritmo.pausa, PARTIDA)
        ritmo.acreditar_respuesta_correcta()
        self.assertEqual(ritmo.pausa, BAJADA_S[0])

    def test_una_web_caida_devuelve_a_la_partida_sin_cambiar_de_escalon(self) -> None:
        """Lo bajado se retira; el escalón, los reintentos y la espera acumulada no se tocan."""
        ritmo = bajado_del_todo()
        self.assertEqual(ritmo.pausa, PAUSA_MINIMA_S)
        ritmo.volver_a_la_partida()
        self.assertEqual((ritmo.pausa, ritmo.escalon, ritmo.reintentos, ritmo.espera_acumulada_s), (PARTIDA, 0, 0, 0.0))

    def test_una_protesta_en_la_minima_decide_lo_mismo_que_en_la_partida(self) -> None:
        """La escalera de protestas no cambia: misma decisión y mismo escalón con el servidor bajado o sin bajar."""
        for codigo, retry_after in ((429, None), (429, 1.0), (503, 120.0), (403, None), (429, 0.0)):
            with self.subTest(codigo=codigo, retry_after=retry_after):
                bajado, nuevo = bajado_del_todo(), RitmoDelServidor()
                decisiones = [
                    decidir_tras_la_falla(ritmo, IntentosDeLaPeticion(True), codigo, retry_after)
                    for ritmo in (bajado, nuevo)
                ]
                self.assertEqual(decisiones[0], decisiones[1])
                self.assertEqual(bajado, nuevo)
                self.assertGreater(bajado.pausa, PARTIDA)

    def test_tras_una_protesta_ya_no_baja_en_el_ciclo(self) -> None:
        """Ni treinta respuestas correctas devuelven al servidor por debajo del escalón al que subió."""
        ritmo = bajado_del_todo()
        decidir_tras_la_falla(ritmo, IntentosDeLaPeticion(True), 429, None)
        subido = ritmo.pausa
        for _ in range(30):
            ritmo.acreditar_respuesta_correcta()
        self.assertEqual((ritmo.pausa, ritmo.bajada, ritmo.correctas), (subido, 0, 0))
        self.assertEqual(subido, ESCALERA_S[PRIMER_ESCALON + 1])

    def test_el_ritmo_compartido_conserva_la_bajada_y_desconfia_de_lo_que_no_entiende(self) -> None:
        """La bajada viaja en el archivo compartido; un valor imposible deja al servidor en lo más prudente."""
        ritmo = bajado_del_todo()
        ritmo.acreditar_respuesta_correcta()
        self.assertEqual(RitmoDelServidor.desde_bytes(ritmo.a_bytes()), ritmo)
        medio = RitmoDelServidor(bajada=1, correctas=2)
        self.assertEqual(RitmoDelServidor.desde_bytes(medio.a_bytes()).pausa, BAJADA_S[0])
        validos = medio.a_bytes().decode("ascii")
        for alterado in (
            validos.replace('"bajada": 1', f'"bajada": {len(BAJADA_S) + 1}'),
            validos.replace('"bajada": 1', '"bajada": -1'),
            validos.replace('"bajada": 1', '"bajada": true'),
            validos.replace('"correctas": 2', f'"correctas": {CORRECTAS_PARA_BAJAR}'),
            validos.replace('"correctas": 2', '"correctas": 0.5'),
            validos.replace(', "bajada": 1', ""),
            validos.replace(', "correctas": 2', ""),
        ):
            with self.subTest(contenido=alterado):
                self.assertNotEqual(alterado, validos)
                leido = RitmoDelServidor.desde_bytes(alterado.encode("ascii"))
                self.assertEqual((leido.escalon, leido.pausa), (ULTIMO_ESCALON, ESCALERA_S[-1]))
                self.assertTrue(leido.espera_agotada)


class BajadaEnRed(unittest.TestCase):
    """`red.descargar_url` contra el servidor local: las esperas siguen a la bajada y a lo que la corta."""

    def setUp(self) -> None:
        """Un reloj virtual para las pausas de red."""
        self.reloj = RelojVirtual()

    def pedir(self, guion: list[Respuesta], veces: int, **opciones: object) -> list[int]:
        """Pide `veces` la misma ruta; las fallas HTTP que se propagan quedan en `self.fallas`.

        Returns:
            Los códigos que respondió el servidor, en orden.
        """
        self.fallas: list[int] = []
        with ServidorSimulado({"/a": guion}).en_marcha() as servidor, pausas_virtuales(self.reloj) as pausas:
            for _ in range(veces):
                try:
                    red.descargar_url(servidor.url("/a"), **opciones)
                except HTTPError as error:
                    self.fallas.append(error.code)
                except FormatoInesperado:
                    self.fallas.append(-1)
            self.ritmo = pausas.ritmo(servidor.url("/a"))
            self.registro = pausas.registro.como_json(pausas._ritmos)["127.0.0.1"]
            return [recibida.codigo for recibida in servidor.recibidas]

    def assertEsperas(self, esperadas: list[float]) -> None:  # noqa: N802 - estilo de unittest
        """Las esperas virtuales, con la holgura de los segundos reales entre dos lecturas del reloj."""
        self.assertEqual(len(self.reloj.esperas), len(esperadas), self.reloj.esperas)
        for medida, esperada in zip(self.reloj.esperas, esperadas, strict=True):
            self.assertAlmostEqual(medida, esperada, delta=HOLGURA)

    def test_ocho_correctas_bajan_a_la_minima_y_las_esperas_lo_siguen(self) -> None:
        """Dos esperas de 0,5 s, tres de 0,3 s y, desde la sexta respuesta, 0,2 s; el registro dice la pausa final."""
        self.assertEqual(self.pedir([OK], 8), [200] * 8)
        self.assertEsperas([0.5, 0.5, 0.3, 0.3, 0.3, 0.2, 0.2])
        self.assertEqual(self.ritmo.pausa, PAUSA_MINIMA_S)
        self.assertEqual(self.registro["escalon_final_s"], PAUSA_MINIMA_S)

    def test_un_429_en_la_minima_sube_como_desde_la_partida_y_ya_no_baja(self) -> None:
        """Seis correctas, un 429 y siete correctas: reintento a los 2 s y, desde ahí, 1 s entre peticiones."""
        codigos = self.pedir([*[OK] * 6, Respuesta(429), OK], 13)
        self.assertEqual(codigos, [*[200] * 6, 429, *[200] * 7])
        self.assertEqual(self.fallas, [])
        self.assertEsperas([0.5, 0.5, 0.3, 0.3, 0.3, 0.2, 2.0, *[1.0] * 6])
        self.assertEqual((self.ritmo.pausa, self.ritmo.bajada), (1.0, 0))

    def test_un_500_devuelve_a_la_partida_con_un_solo_envio(self) -> None:
        """La web caída sigue siendo un solo envío sin espera propia; la siguiente petición ya espera 0,5 s."""
        codigos = self.pedir([*[OK] * 6, Respuesta(500), OK], 9)
        self.assertEqual(codigos, [*[200] * 6, 500, 200, 200])
        self.assertEqual(self.fallas, [500])
        self.assertEsperas([0.5, 0.5, 0.3, 0.3, 0.3, 0.2, 0.5, 0.5])
        self.assertEqual((self.ritmo.escalon, self.ritmo.pausa, self.ritmo.reintentos), (PRIMER_ESCALON, PARTIDA, 0))

    def test_un_404_solo_corta_la_racha(self) -> None:
        """Una respuesta definitiva ni sube ni devuelve a la partida: la cuenta para bajar empieza de nuevo."""
        codigos = self.pedir([OK, OK, Respuesta(404), OK, OK, OK], 6)
        self.assertEqual(codigos, [200, 200, 404, 200, 200, 200])
        self.assertEqual(self.fallas, [404])
        self.assertEsperas([0.5] * 5)
        self.assertEqual(self.ritmo.pausa, BAJADA_S[0])

    def test_una_respuesta_que_no_pasa_su_control_no_cuenta(self) -> None:
        """Un 200 cuyo contenido rechaza el lector no es una respuesta correcta leída entera."""

        def rechazar(_cuerpo: bytes, _cabeceras: object) -> None:
            raise FormatoInesperado("contenido que no es el esperado")

        self.assertEqual(self.pedir([OK], 4, comprobar=rechazar), [200] * 4)
        self.assertEqual(self.fallas, [-1] * 4)
        self.assertEsperas([0.5] * 3)
        self.assertEqual((self.ritmo.pausa, self.ritmo.correctas), (PARTIDA, 0))


class BajadaEntreProcesosYClientes(unittest.TestCase):
    """La bajada se comparte por la carpeta de turnos y no alcanza a los clientes con pausa fija."""

    def setUp(self) -> None:
        """Un reloj común que solo avanza al dormir."""
        self.ahora = 0.0
        self.esperas: list[float] = []

    def leer(self) -> float:
        """La hora del reloj común.

        Returns:
            Los segundos transcurridos.
        """
        return self.ahora

    def dormir(self, segundos: float) -> None:
        """Anota la espera y adelanta el reloj."""
        self.esperas.append(segundos)
        self.ahora += segundos

    def consultar(self, pausas: red.PausasPorDominio, url: str, codigo: int | None = 200) -> None:
        """Una consulta de fuente que se cierra bien tras anotar su código (o sin anotarlo)."""
        with pausas.consulta(url):
            if codigo is not None:
                pausas.anotar_codigo(codigo)
            self.ahora += 0.01  # lo que tarda la respuesta

    @staticmethod
    def romper(pausas: red.PausasPorDominio, url: str) -> None:
        """Una consulta que recibe un 200 y se rompe al leerlo.

        Raises:
            ConnectionResetError: Siempre, con el código ya anotado.
        """
        with pausas.consulta(url):
            pausas.anotar_codigo(200)
            raise ConnectionResetError("la lectura se rompe después de las cabeceras")

    def test_la_bajada_y_la_protesta_se_comparten_entre_procesos(self) -> None:
        """Lo que baja un proceso lo ve el otro en cuanto toma el turno, y una protesta frena a los dos."""
        with tempfile.TemporaryDirectory() as carpeta:
            uno, otro = (
                red.PausasPorDominio(self.leer, self.dormir, TurnosEntreProcesos(Path(carpeta), self.leer, self.dormir))
                for _ in range(2)
            )
            for _ in range(CORRECTAS_PARA_BAJAR):
                self.consultar(uno, A)
            self.assertEqual(uno.ritmo(A).pausa, BAJADA_S[0])
            self.esperas.clear()
            # El otro proceso aún no conoce al servidor: su primera espera no baja de la pausa de partida.
            self.consultar(otro, A)
            self.assertAlmostEqual(sum(self.esperas), PARTIDA)
            self.assertEqual((otro.ritmo(A).bajada, otro.ritmo(A).correctas), (1, 1))
            self.esperas.clear()
            self.consultar(otro, A)
            self.assertAlmostEqual(sum(self.esperas), BAJADA_S[0])
            # La racha es del servidor, no del proceso: la tercera correcta la pone el primero y baja para los dos.
            self.consultar(uno, A)
            self.assertEqual(uno.ritmo(A).pausa, PAUSA_MINIMA_S)
            with otro.consulta(A):
                otro.anotar_codigo(429)
                otro.decidir(429, None, IntentosDeLaPeticion(False), None)
            self.esperas.clear()
            self.consultar(uno, A)
            self.assertEqual(uno.ritmo(A).pausa, ESCALERA_S[PRIMER_ESCALON + 1])
            self.assertGreaterEqual(sum(self.esperas), ESCALERA_S[PRIMER_ESCALON + 1] - 0.011)
            for _ in range(2 * CORRECTAS_PARA_BAJAR):
                self.consultar(uno, A)
                self.consultar(otro, A)
            self.assertEqual({uno.ritmo(A).pausa, otro.ritmo(A).pausa}, {ESCALERA_S[PRIMER_ESCALON + 1]})

    def test_una_redireccion_corta_la_racha_del_origen_y_la_respuesta_cuenta_para_el_destino(self) -> None:
        """El origen respondió con un salto, no con una respuesta correcta; la que se lee entera es la del destino."""
        pausas = red.PausasPorDominio(self.leer, self.dormir)
        for _ in range(2):
            self.consultar(pausas, A)
        self.assertEqual(pausas.ritmo(A).correctas, 2)
        with pausas.consulta(A):
            pausas.redireccion(A, B)
            pausas.anotar_codigo(200)
        self.assertEqual((pausas.ritmo(A).correctas, pausas.ritmo(B).correctas), (0, 1))

    def test_sin_codigo_anotado_o_con_la_consulta_rota_no_se_acredita_nada(self) -> None:
        """Solo cuenta un 2xx anotado en una consulta que se cierra sin excepción."""
        pausas = red.PausasPorDominio(self.leer, self.dormir)
        for _ in range(2 * CORRECTAS_PARA_BAJAR):
            self.consultar(pausas, A, codigo=None)
            with self.assertRaises(ConnectionResetError):
                self.romper(pausas, A)
        self.assertEqual((pausas.ritmo(A).pausa, pausas.ritmo(A).correctas), (PARTIDA, 0))

    def test_un_cliente_con_pausa_fija_ni_baja_ni_aprovecha_lo_bajado(self) -> None:
        """R2, GitHub y el Worker esperan sus 2 s aunque el servidor esté en la mínima, y no mueven su racha."""
        pausas = red.PausasPorDominio(self.leer, self.dormir)
        with mock.patch.object(red, "PAUSAS", pausas):
            for _ in range(CORRECTAS_PARA_BAJAR * len(BAJADA_S) - 1):
                self.consultar(pausas, A)
            antes = (pausas.ritmo(A).bajada, pausas.ritmo(A).correctas)
            self.esperas.clear()
            for _ in range(2 * CORRECTAS_PARA_BAJAR):
                with red.turno_por_dominio(A):
                    pausas.anotar_codigo(200)
            self.assertEqual((pausas.ritmo(A).bajada, pausas.ritmo(A).correctas), antes)
            self.assertEqual(self.esperas, [red.PAUSA_MAXIMA_S] * (2 * CORRECTAS_PARA_BAJAR))


if __name__ == "__main__":
    unittest.main()
