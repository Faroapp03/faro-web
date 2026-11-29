"""La escalera de pausas por servidor: cuándo sube, cuánto se espera, cuándo se repite y cuándo se propaga la falla."""

import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path

from plataforma_datos.comun import ritmo_adaptativo as ritmo
from plataforma_datos.comun.ritmo_adaptativo import (
    IntentosDeLaPeticion,
    RegistroDelRitmo,
    RitmoDelServidor,
    decidir_tras_la_falla,
    resumir_registros,
    segundos_de_retry_after,
)


def decisiones(fallas: list[tuple[int | None, float | None]], escalon: int = 0) -> list[tuple[float | None, str]]:
    """Aplica una serie de fallas a una misma petición, en un servidor nuevo.

    Returns:
        (espera, motivo) de cada falla, y el escalón final como última pareja (pausa, «escalon»).
    """
    servidor, intentos = RitmoDelServidor(escalon), IntentosDeLaPeticion(reintentable=True)
    salida = [
        (decision.espera, decision.motivo)
        for codigo, retry_after in fallas
        for decision in [decidir_tras_la_falla(servidor, intentos, codigo, retry_after)]
    ]
    return [*salida, (servidor.pausa, "escalon")]


class PruebaEscalera(unittest.TestCase):
    """Solo una señal explícita del servidor sube la pausa, y nunca la baja."""

    def test_un_servidor_nuevo_empieza_en_medio_segundo(self) -> None:
        """El primer escalón es 0,5 s y la escalera es 0,5 → 1 → 1,5 → 2."""
        self.assertEqual(RitmoDelServidor().pausa, 0.5)
        self.assertEqual(ritmo.ESCALERA_S, (0.5, 1.0, 1.5, 2.0))

    def test_429_sin_retry_after_sube_un_escalon_y_espera_el_doble(self) -> None:
        """Dos 429 seguidos: 1 s y espera 2 s; 1,5 s y espera 3 s."""
        self.assertEqual(
            decisiones([(429, None), (429, None)]), [(2.0, "protesta"), (3.0, "protesta"), (1.5, "escalon")]
        )

    def test_retry_after_sube_al_menos_un_escalon_y_se_espera_lo_mayor(self) -> None:
        """Destino max(escalón+1, el que cubre R); espera max(R, nueva pausa)."""
        casos = ((1.0, 1.0, 1.0), (1.2, 1.5, 1.5), (120.0, 120.0, 2.0), (0.0, 1.0, 1.0))
        for retry_after, espera, pausa in casos:
            with self.subTest(retry_after=retry_after):
                self.assertEqual(decisiones([(429, retry_after)]), [(espera, "protesta"), (pausa, "escalon")])

    def test_el_escalon_nunca_baja_y_cada_protesta_sube(self) -> None:
        """Un Retry-After corto en 1,5 s sube igualmente a 2 s."""
        self.assertEqual(decisiones([(429, 1.0)], escalon=2)[-1], (2.0, "escalon"))

    def test_503_con_retry_after_es_protesta_y_sin_el_es_caida(self) -> None:
        """Con Retry-After sube y se repite; sin él, la falla se propaga sin cambiar la pausa."""
        self.assertEqual(decisiones([(503, 5.0)]), [(5.0, "protesta"), (2.0, "escalon")])
        self.assertEqual(decisiones([(503, None)]), [(None, "web-caida"), (0.5, "escalon")])

    def test_403_solo_un_reintento(self) -> None:
        """El primer 403 sube y se repite; el segundo falla de inmediato."""
        self.assertEqual(
            decisiones([(403, None), (403, None)]),
            [(2.0, "protesta"), (None, "prohibido-repetido"), (1.5, "escalon")],
        )

    def test_en_el_ultimo_escalon_la_segunda_protesta_rinde(self) -> None:
        """Ya en 2 s, la primera protesta se repite (4 s); la segunda rinde al servidor."""
        self.assertEqual(
            decisiones([(429, None), (429, 1.0)], escalon=3),
            [(4.0, "protesta"), (None, "rendido"), (2.0, "escalon")],
        )

    def test_como_mucho_tres_reintentos(self) -> None:
        """Desde 0,5 s, tres 429 se repiten (1, 1,5 y 2 s); el cuarto ya no: tres por servidor y ciclo."""
        resultado = decisiones([(429, None)] * 4)
        self.assertEqual([espera for espera, _ in resultado[:4]], [2.0, 3.0, 4.0, None])
        self.assertEqual(resultado[3][1], "tope-de-reintentos-del-servidor")

    def test_web_caida_no_se_repite_ni_cambia_la_pausa(self) -> None:
        """Sin respuesta, 500, 502 y 504: se propaga en el acto; la pausa sigue en 0,5 s."""
        for codigo in (None, 500, 502, 504):
            with self.subTest(codigo=codigo):
                self.assertEqual(decisiones([(codigo, None)]), [(None, "web-caida"), (0.5, "escalon")])

    def test_404_y_410_no_cambian_nada(self) -> None:
        """Respuestas definitivas: ni se repiten ni cambian la pausa."""
        for codigo in (404, 410, 400):
            with self.subTest(codigo=codigo):
                self.assertEqual(decisiones([(codigo, None)]), [(None, "definitiva"), (0.5, "escalon")])

    def test_un_post_sube_el_escalon_pero_no_se_repite(self) -> None:
        """La señal del servidor vale para todas sus peticiones; el envío no idempotente no se repite."""
        servidor = RitmoDelServidor()
        decision = decidir_tras_la_falla(servidor, IntentosDeLaPeticion(reintentable=False), 429, None)
        self.assertEqual((decision.espera, decision.motivo, servidor.pausa), (None, "no-idempotente", 1.0))

    def test_el_tope_de_espera_del_servidor_corta_el_bucle(self) -> None:
        """Con la espera casi agotada, ninguna protesta cuya espera no quepa se repite."""
        servidor = RitmoDelServidor(espera_acumulada_s=ritmo.TOPE_DE_ESPERA_S - 10)
        decision = decidir_tras_la_falla(servidor, IntentosDeLaPeticion(True), 429, 300.0)
        self.assertEqual((decision.espera, decision.motivo), (None, "tope-de-espera"))
        self.assertEqual(servidor.espera_acumulada_s, ritmo.TOPE_DE_ESPERA_S - 10)

    def test_la_espera_no_pasa_del_plazo_de_la_peticion(self) -> None:
        """Si la espera no cabe en lo que queda de plazo, la falla se propaga sin esperar."""
        servidor = RitmoDelServidor()
        decision = decidir_tras_la_falla(servidor, IntentosDeLaPeticion(True), 429, 60.0, restante_s=10.0)
        self.assertEqual((decision.espera, decision.motivo), (None, "plazo"))
        self.assertEqual(servidor.espera_acumulada_s, 0.0)


class PruebaRetryAfter(unittest.TestCase):
    """Retry-After en segundos o como fecha HTTP, con tope de cinco minutos."""

    AHORA = datetime(2026, 11, 29, 8, 0, 0, tzinfo=UTC)

    def test_segundos_y_fecha(self) -> None:
        """«120» son 120 s; una fecha 90 s después, 90 s; una fecha pasada, 0."""
        self.assertEqual(segundos_de_retry_after("120", self.AHORA), 120.0)
        self.assertEqual(segundos_de_retry_after("Sun, 29 Nov 2026 08:01:30 GMT", self.AHORA), 90.0)
        self.assertEqual(segundos_de_retry_after("Sun, 29 Nov 2026 07:00:00 GMT", self.AHORA), 0.0)

    def test_tope_de_cinco_minutos(self) -> None:
        """Ni en segundos ni en fecha se espera más de 300 s."""
        self.assertEqual(segundos_de_retry_after("86400", self.AHORA), 300.0)
        self.assertEqual(segundos_de_retry_after("Mon, 30 Nov 2026 08:00:00 GMT", self.AHORA), 300.0)

    def test_sin_cabecera_o_ilegible_cuenta_como_ausente(self) -> None:
        """Ausente, negativa, decimal o texto: None, como si no la trajera."""
        for valor in (None, "-5", "1.5", "pronto", ""):
            with self.subTest(valor=valor):
                self.assertIsNone(segundos_de_retry_after(valor, self.AHORA))


class PruebaRitmoCompartido(unittest.TestCase):
    """El ritmo se guarda en bytes y, si no se entiende, se lee del lado prudente."""

    def test_ida_y_vuelta(self) -> None:
        """Lo que se escribe se lee igual."""
        original = RitmoDelServidor(2, 12.5, 40.0)
        self.assertEqual(RitmoDelServidor.desde_bytes(original.a_bytes()), original)

    def test_vacio_es_un_servidor_nuevo_e_ilegible_es_el_ultimo_escalon_sin_mas_espera(self) -> None:
        """Vacío: primer escalón. Ilegible o fuera de rango: último escalón y tope de espera agotado."""
        self.assertEqual(RitmoDelServidor.desde_bytes(b""), RitmoDelServidor())
        prudente = RitmoDelServidor(
            ritmo.ULTIMO_ESCALON, 0.0, ritmo.TOPE_DE_ESPERA_S, ritmo.PROTESTAS_PARA_RENDIRSE, ritmo.MAX_REINTENTOS
        )
        for contenido in (b"{", b'{"escalon": 9, "no_antes_de": 0, "espera_acumulada_s": 0}', b"[]", b"\xff"):
            with self.subTest(contenido=contenido):
                self.assertEqual(RitmoDelServidor.desde_bytes(contenido), prudente)


class PruebaRegistro(unittest.TestCase):
    """Cada proceso deja su registro en la carpeta de turnos y una función los suma para el informe del ciclo."""

    def test_resumen_de_dos_procesos(self) -> None:
        """Las cuentas se suman; el escalón final es el más alto de los procesos y el mínimo, el más bajo."""
        with tempfile.TemporaryDirectory() as temporal:
            carpeta = Path(temporal)
            for numero, (codigo, escalon) in enumerate(((429, 1), (200, 0))):
                registro = RegistroDelRitmo()
                servidor = registro.de("www.ejemplo.invalid")
                servidor.peticiones, servidor.reintentos, servidor.segundos_esperados = 2, numero, 1.5
                servidor.codigos[str(codigo)] += 2
                registro.escribir(carpeta, {"www.ejemplo.invalid": RitmoDelServidor(escalon)})
                # Otro proceso tendría otro PID: el registro del primero se aparta con otro nombre.
                for propio in carpeta.glob(f"[!o]*{ritmo.SUFIJO_DEL_REGISTRO}"):
                    propio.rename(carpeta / f"otro-{numero}{ritmo.SUFIJO_DEL_REGISTRO}")
            self.assertEqual(len(list(carpeta.glob(f"*{ritmo.SUFIJO_DEL_REGISTRO}"))), 2)
            resumen = resumir_registros(carpeta)
        self.assertEqual(
            resumen["www.ejemplo.invalid"],
            {
                "peticiones": 4,
                "codigos": {"200": 2, "429": 2},
                "reintentos": 1,
                "esperas": 0,
                "segundos_esperados": 3.0,
                "escalon_minimo_s": 0.5,
                "escalon_final_s": 1.0,
                "protestas": 0,
                "retry_after_s": [],
                "sin_reintento": {},
                "rendido": False,
                "aplazado": False,
            },
        )


if __name__ == "__main__":
    unittest.main()
