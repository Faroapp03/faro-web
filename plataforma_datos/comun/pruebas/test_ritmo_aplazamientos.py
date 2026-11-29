"""Lo que pide un servidor al protestar se respeta aunque la petición no se repita, y un servidor rendido calla.

Una protesta con Retry-After que no se reintenta (plazo, envío no idempotente, topes, 403 repetido) deja aplazado al
servidor lo que pidió, con el tope de un aplazamiento: la petición siguiente espera a que venza o, si no cabe en su
plazo, no sale. Un servidor que se rinde sin Retry-After queda aplazado ese tope: las peticiones siguientes fallan
sin enviarse (ServidorAplazado) en vez de salir una tras otra.
"""

import contextlib
import unittest
from urllib.error import HTTPError

from plataforma_datos.comun import red
from plataforma_datos.comun.pruebas.servidor_simulado import RelojVirtual, Respuesta, ServidorSimulado, pausas_virtuales
from plataforma_datos.comun.ritmo_adaptativo import (
    MAX_REINTENTOS,
    TOPE_RETRY_AFTER_S,
    ULTIMO_ESCALON,
    IntentosDeLaPeticion,
    PlazoSinEnvio,
    RitmoDelServidor,
    ServidorAplazado,
    decidir_tras_la_falla,
)

HOLGURA = 0.5
PIDE_TREINTA = Respuesta(429, {"Retry-After": "30"})
BIEN = Respuesta(200)


class ProtestaQueNoSeRepite(unittest.TestCase):
    """El Retry-After de una protesta sin reintento aplaza igualmente al servidor."""

    def test_cada_motivo_sin_reintento_devuelve_el_aplazamiento_pedido(self) -> None:
        """Plazo, envío no idempotente, tope de la petición, tope del servidor y 403 repetido: los 30 s se respetan."""
        casos = {
            "plazo": (RitmoDelServidor(), IntentosDeLaPeticion(True), 429, 5.0),
            "no-idempotente": (RitmoDelServidor(), IntentosDeLaPeticion(False), 429, None),
            "tope-de-reintentos": (RitmoDelServidor(), IntentosDeLaPeticion(True, MAX_REINTENTOS), 429, None),
            "tope-de-reintentos-del-servidor": (
                RitmoDelServidor(reintentos=MAX_REINTENTOS),
                IntentosDeLaPeticion(True),
                429,
                None,
            ),
            "prohibido-repetido": (RitmoDelServidor(), IntentosDeLaPeticion(True, 1, prohibido=True), 403, None),
        }
        for motivo, (ritmo, intentos, codigo, restante) in casos.items():
            with self.subTest(motivo=motivo):
                decision = decidir_tras_la_falla(ritmo, intentos, codigo, 30.0, restante)
                self.assertEqual((decision.espera, decision.motivo, decision.aplazamiento_s), (None, motivo, 30.0))

    def test_sin_retry_after_una_protesta_que_no_se_repite_no_aplaza(self) -> None:
        """Sin cabecera no hay nada que respetar: el servidor solo sube de escalón."""
        decision = decidir_tras_la_falla(RitmoDelServidor(), IntentosDeLaPeticion(False), 429, None)
        self.assertEqual((decision.motivo, decision.aplazamiento_s), ("no-idempotente", None))

    def test_la_peticion_siguiente_espera_lo_que_pidio_el_servidor(self) -> None:
        """Un POST con 429 y Retry-After: 30 no se repite; el GET siguiente sale 30 s después, no a los 2 s."""
        reloj = RelojVirtual()
        guion = {"/a": [PIDE_TREINTA, BIEN]}
        with ServidorSimulado(guion).en_marcha() as servidor, pausas_virtuales(reloj):
            with self.assertRaises(HTTPError):
                red.descargar_url(servidor.url("/a"), cuerpo=b"x")
            self.assertEqual(reloj.esperas, [])
            red.descargar_url(servidor.url("/a"))
        self.assertEqual([recibida.codigo for recibida in servidor.recibidas], [429, 200])
        self.assertEqual(len(reloj.esperas), 1)
        self.assertAlmostEqual(reloj.esperas[0], 30.0, delta=HOLGURA)

    def test_si_el_aplazamiento_no_cabe_en_el_plazo_la_peticion_no_sale(self) -> None:
        """Con 30 s de aplazamiento y un plazo de 5 s, la petición siguiente falla sin esperar ni enviarse."""
        reloj = RelojVirtual()
        with ServidorSimulado({"/a": [PIDE_TREINTA, BIEN]}).en_marcha() as servidor, pausas_virtuales(reloj) as pausas:
            with self.assertRaises(HTTPError):
                red.descargar_url(servidor.url("/a"), cuerpo=b"x")
            with self.assertRaises(PlazoSinEnvio), pausas.consulta(servidor.url("/a"), hasta=reloj.leer() + 5.0):
                self.fail("la petición no debía salir")
        self.assertEqual(len(servidor.recibidas), 1)
        self.assertEqual(reloj.esperas, [])

    def test_el_aplazamiento_no_pasa_del_tope(self) -> None:
        """Aunque llegue un valor mayor, el servidor no queda aplazado más de TOPE_RETRY_AFTER_S."""
        reloj = RelojVirtual()
        with ServidorSimulado({"/a": [BIEN]}).en_marcha() as servidor, pausas_virtuales(reloj) as pausas:
            url = servidor.url("/a")
            with pausas.consulta(url):
                ahora = reloj.leer()
                self.assertIsNone(pausas.decidir(429, 5000.0, IntentosDeLaPeticion(False), None))
            self.assertLessEqual(pausas.ritmo(url).no_antes_de, ahora + TOPE_RETRY_AFTER_S + HOLGURA)
            self.assertGreater(pausas.ritmo(url).no_antes_de, ahora + TOPE_RETRY_AFTER_S - HOLGURA)


class RendidoSinRetryAfter(unittest.TestCase):
    """Un servidor que se rinde sin decir cuánto esperar queda aplazado el tope de un aplazamiento."""

    def test_al_rendirse_sin_cabecera_el_aplazamiento_es_el_tope(self) -> None:
        """La segunda protesta en el último escalón, sin Retry-After, pide callar TOPE_RETRY_AFTER_S."""
        ritmo = RitmoDelServidor(ULTIMO_ESCALON)
        decisiones = [decidir_tras_la_falla(ritmo, IntentosDeLaPeticion(True), 429, None) for _ in range(2)]
        self.assertEqual(decisiones[0].motivo, "protesta")
        self.assertEqual((decisiones[1].motivo, decisiones[1].aplazamiento_s), ("rendido", TOPE_RETRY_AFTER_S))

    def test_rendido_con_cabecera_respeta_la_cabecera(self) -> None:
        """Si al rendirse dice cuánto, se respeta eso y no el tope."""
        ritmo = RitmoDelServidor(ULTIMO_ESCALON, protestas_arriba=1)
        decision = decidir_tras_la_falla(ritmo, IntentosDeLaPeticion(True), 429, 40.0)
        self.assertEqual((decision.motivo, decision.aplazamiento_s), ("rendido", 40.0))

    def test_las_peticiones_siguientes_no_salen_hasta_que_vence_el_tope(self) -> None:
        """403 siempre: tras rendirse, nada sale durante el tope; pasado, sale una y vuelve a callar.

        Es lo que le ocurre a una fuente que pagina o a los enlaces de un mismo servidor: cada petición siguiente
        falla en el acto, sin enviarse, en lugar de salir cada 2 s contra un servidor que ya dijo que no.
        """
        reloj = RelojVirtual()
        aplazadas = 0
        with ServidorSimulado({"/a": [Respuesta(403)]}).en_marcha() as servidor, pausas_virtuales(reloj) as pausas:
            for _ in range(10):
                try:
                    red.descargar_url(servidor.url("/a"))
                except ServidorAplazado:
                    aplazadas += 1
                except HTTPError:
                    pass
            self.assertEqual((len(servidor.recibidas), aplazadas), (2 + 2 + 1, 7))
            self.assertTrue(pausas.ritmo(servidor.url("/a")).rendido)
            reloj.dormir(TOPE_RETRY_AFTER_S)
            with contextlib.suppress(HTTPError):
                red.descargar_url(servidor.url("/a"))
            self.assertEqual(len(servidor.recibidas), 6)
            with self.assertRaises(ServidorAplazado):
                red.descargar_url(servidor.url("/a"))
            self.assertEqual(len(servidor.recibidas), 6)


if __name__ == "__main__":
    unittest.main()
