"""El comprobador de enlaces con el ritmo de red, contra un servidor local: lo que se envía y lo que se espera.

Una web caída es un solo envío por enlace y sin espera; un dominio que protesta lo frena el propio comprobador tras
tres consultas seguidas (lector.LIMITES_SEGUIDOS), o antes si el transporte ya no le envía nada (servidor rendido y
aplazado), y red no repite más de lo que su escalera concede. Una petición que no llega a salir no es una observación:
ni cuenta como consulta ni cambia el estado del enlace.
"""

import socket
import unittest
from unittest import mock

from plataforma_datos.comun.pruebas.servidor_simulado import RelojVirtual, Respuesta, ServidorSimulado, pausas_virtuales
from plataforma_datos.comun.ritmo_adaptativo import ServidorAplazado
from plataforma_datos.cursos.fuentes.enlaces import consulta, lector
from plataforma_datos.cursos.fuentes.enlaces.candidatos import Candidato
from plataforma_datos.cursos.fuentes.enlaces.observaciones import CURSOS, PROGRAMAS, WEBS

ENLACES = 5


def ciclo(base: str, reloj: RelojVirtual) -> tuple[dict, list[dict]]:
    """Comprueba cinco webs de un mismo servidor con la consulta real.

    Returns:
        El informe del ciclo y las observaciones, en orden.
    """
    observadas: list[dict] = []

    def pedir(url: str, conjunto: str) -> dict:
        observada = consulta.consultar(url, conjunto)
        observadas.append(observada)
        return observada

    candidatos = [Candidato(f"{base}/{n}", WEBS, f"{base}/{n}") for n in range(ENLACES)]
    with pausas_virtuales(reloj):
        _, informe = lector.comprobar_ciclo(candidatos, {WEBS: {}, CURSOS: {}, PROGRAMAS: {}}, pedir)
    return informe, observadas


class PruebaEnlacesConRitmo(unittest.TestCase):
    """Lo que llega al servidor por cada enlace."""

    def recorrer(self, respuesta: Respuesta) -> tuple[ServidorSimulado, RelojVirtual, dict, list[dict]]:
        """Un ciclo de cinco enlaces que responden todos lo mismo.

        Returns:
            El servidor, el reloj, el informe y las observaciones.
        """
        reloj = RelojVirtual()
        servidor = ServidorSimulado({f"/{n}": [respuesta] for n in range(ENLACES)})
        with servidor.en_marcha():
            informe, observadas = ciclo(servidor.base, reloj)
        return servidor, reloj, informe, observadas

    def test_un_500_es_un_envio_por_enlace_sin_espera_de_reintento(self) -> None:
        """Cinco enlaces caídos: cinco envíos y solo la pausa de cortesía de 0,5 s entre uno y otro."""
        servidor, reloj, _, observadas = self.recorrer(Respuesta(500))
        self.assertEqual(len(servidor.recibidas), ENLACES)
        self.assertTrue(all(espera <= 0.5 for espera in reloj.esperas), reloj.esperas)  # noqa: PLR2004 - 0,5 s
        self.assertEqual([o["codigo_http"] for o in observadas], [500] * ENLACES)

    def test_un_puerto_cerrado_no_espera(self) -> None:
        """Sin servidor: cinco consultas sin respuesta y ninguna espera de reintento."""
        with socket.socket() as libre:
            libre.bind(("127.0.0.1", 0))
            puerto = libre.getsockname()[1]
        reloj = RelojVirtual()
        _, observadas = ciclo(f"http://127.0.0.1:{puerto}", reloj)
        self.assertEqual(len(observadas), ENLACES)
        self.assertTrue(all(espera <= 0.5 for espera in reloj.esperas), reloj.esperas)  # noqa: PLR2004 - 0,5 s

    def test_el_freno_del_comprobador_actua_tras_tres_consultas(self) -> None:
        """403 siempre: tres consultas y el dominio queda frenado; red repite solo las dos primeras (escalera)."""
        servidor, _, informe, observadas = self.recorrer(Respuesta(403))
        self.assertEqual(len(observadas), lector.LIMITES_SEGUIDOS)
        self.assertEqual(informe["dominios_con_limite"], ["127.0.0.1"])
        self.assertEqual(len(servidor.recibidas), 2 + 2 + 1)

    def test_el_freno_con_429_sin_retry_after(self) -> None:
        """429 siempre: la primera consulta sube la escalera entera (cuatro envíos) y la segunda rinde al servidor.

        Rendido sin Retry-After, el transporte no le envía nada más: el tercer enlace no llega a salir, no cuenta
        como consulta ni se anota, y el dominio queda frenado para el resto del ciclo.
        """
        servidor, _, informe, observadas = self.recorrer(Respuesta(429))
        self.assertEqual([o["codigo_http"] for o in observadas], [429, 429])
        self.assertEqual((informe["consultadas"], informe["sin_consultar"]), (2, ENLACES - 2))
        self.assertEqual(informe["dominios_con_limite"], ["127.0.0.1"])
        self.assertEqual(len(servidor.recibidas), 4 + 1)

    def test_un_servidor_aplazado_no_gasta_la_porcion_ni_toca_sus_enlaces(self) -> None:
        """Con un servidor rendido y otro sano, el ciclo sigue con el sano y los enlaces del primero no se anotan."""
        reloj = RelojVirtual()
        rendido = ServidorSimulado({f"/{n}": [Respuesta(429)] for n in range(ENLACES)})
        sano = ServidorSimulado({f"/{n}": [Respuesta(200)] for n in range(ENLACES)})
        with rendido.en_marcha(), sano.en_marcha():
            # El mismo 127.0.0.1 con otro nombre: dos servidores distintos para el ritmo y para el freno.
            base_sana = sano.base.replace("127.0.0.1", "localhost")
            candidatos = [Candidato(f"{rendido.base}/{n}", WEBS, f"{rendido.base}/{n}") for n in range(ENLACES)]
            candidatos += [Candidato(f"{base_sana}/{n}", WEBS, f"{base_sana}/{n}") for n in range(ENLACES)]
            with pausas_virtuales(reloj):
                estado, informe = lector.comprobar_ciclo(
                    candidatos, {WEBS: {}, CURSOS: {}, PROGRAMAS: {}}, consulta.consultar, max_consultas=ENLACES + 2
                )
        self.assertEqual(informe["dominios_con_limite"], ["127.0.0.1"])
        self.assertEqual((informe["consultadas"], informe["corte"]), (2 + ENLACES, None))
        self.assertEqual(len(rendido.recibidas), 4 + 1)
        self.assertEqual(len(sano.recibidas), ENLACES)
        anotados = {url for url in estado[WEBS] if url.startswith(rendido.base)}
        self.assertEqual(anotados, {f"{rendido.base}/0", f"{rendido.base}/1"})

    def test_la_consulta_no_convierte_un_servidor_aplazado_en_observacion(self) -> None:
        """La petición que no sale no deja una observación «sin respuesta»: la excepción sube al ciclo."""
        with (
            mock.patch.object(consulta.red, "descargar_url", side_effect=ServidorAplazado("aplazado")),
            self.assertRaises(ServidorAplazado),
        ):
            consulta.consultar("https://www.ejemplo.invalid/a", WEBS)


if __name__ == "__main__":
    unittest.main()
