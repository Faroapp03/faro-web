"""La pausa entre dos fuentes con red y lo que separa de verdad sus peticiones al mismo servidor.

Cada fuente se descarga en su propio proceso. Las peticiones de dos fuentes seguidas al mismo sitio (la formación y los
enlaces, el SEPE) las separa el turno del servidor, que los procesos del ciclo comparten por la carpeta de turnos: la
pausa de su escalón, y más si protestó. La pausa del coordinador antes de cada fuente es la mínima del ritmo: con ella,
el control de pausas, que solo ve cuándo acaba un proceso y cuándo empieza el siguiente, sigue pudiendo comprobarla.
"""

import contextlib
import io
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest import mock

from plataforma_datos.comun import red, ritmo_adaptativo
from plataforma_datos.comun.ritmo_adaptativo import IntentosDeLaPeticion
from plataforma_datos.comun.turnos_entre_procesos import TurnosEntreProcesos
from plataforma_datos.orquestacion import actualizar, comparar_ciclos

X, Y = "https://x.example/datos", "https://y.example/datos"
LATENCIA_S = 0.01


def _bien(_orden: list[str], _area: Path) -> actualizar.Resultado:
    return actualizar.Resultado(0, "")


class PausaEntreFuentes(unittest.TestCase):
    """Antes de cada descarga con red se espera la pausa mínima del ritmo, y solo entonces."""

    def test_la_pausa_entre_fuentes_es_la_minima_del_ritmo(self) -> None:
        """La pausa por omisión de una actualización es la constante única del ritmo, no una copia."""
        self.assertIs(actualizar.PAUSA_ENTRE_FUENTES, ritmo_adaptativo.PAUSA_MINIMA_S)
        self.assertEqual(actualizar.Opciones().pausa, ritmo_adaptativo.PAUSA_MINIMA_S)

    def test_solo_las_descargas_con_red_esperan(self) -> None:
        """Cada descarga con red espera la pausa entre fuentes; una preparación no espera."""
        ordenes = [
            actualizar.Orden("consorci · descargar", ["a"], "consorci", "descargar"),
            actualizar.Orden("consorci · preparar", ["b"], "consorci", "preparar"),
            actualizar.Orden("enlaces · descargar", ["c"], "enlaces", "descargar"),
        ]
        with mock.patch.object(actualizar.time, "sleep") as dormir, contextlib.redirect_stdout(io.StringIO()):
            actualizar.ejecutar_pasos(Path(), _bien, ordenes, actualizar.Opciones())
        self.assertEqual([llamada.args for llamada in dormir.call_args_list], [(actualizar.PAUSA_ENTRE_FUENTES,)] * 2)


class SeparacionRealEntreFuentes(unittest.TestCase):
    """Dos procesos con la carpeta de turnos del ciclo y un reloj simulado: qué hueco queda entre sus peticiones."""

    def setUp(self) -> None:
        """Un reloj común que solo avanza al dormir o al responder el servidor."""
        self.ahora = 1000.0
        carpeta = tempfile.TemporaryDirectory()
        self.addCleanup(carpeta.cleanup)
        self.carpeta = Path(carpeta.name)

    def leer(self) -> float:
        """La hora del reloj común.

        Returns:
            Los segundos transcurridos.
        """
        return self.ahora

    def dormir(self, segundos: float) -> None:
        """Adelanta el reloj sin esperar de verdad."""
        self.ahora += segundos

    def proceso(self) -> red.PausasPorDominio:
        """Las pausas de un proceso nuevo del ciclo: sin memoria propia, con la carpeta de turnos común.

        Returns:
            Sus pausas.
        """
        return red.PausasPorDominio(self.leer, self.dormir, TurnosEntreProcesos(self.carpeta, self.leer, self.dormir))

    def pedir(self, pausas: red.PausasPorDominio, url: str, codigo: int = 200) -> tuple[float, float]:
        """Una petición de una fuente.

        Returns:
            La hora del envío y la del cierre de la respuesta.
        """
        with pausas.consulta(url):
            envio = self.ahora
            self.ahora += LATENCIA_S
            pausas.anotar_codigo(codigo)
            if codigo != 200:  # noqa: PLR2004 - el código de una respuesta correcta
                pausas.decidir(codigo, None, IntentosDeLaPeticion(False), None)
            return envio, self.ahora

    def hueco(self, destino: str, protesta: bool) -> float:
        """Lo que pasa entre el cierre de la última petición de una fuente y el envío de la primera de la siguiente.

        Returns:
            Los segundos, con la pausa entre fuentes por omisión.
        """
        primera = self.proceso()
        _, cierre = self.pedir(primera, X)
        if protesta:
            _, cierre = self.pedir(primera, X, 429)
        self.dormir(actualizar.PAUSA_ENTRE_FUENTES)
        envio, _ = self.pedir(self.proceso(), destino)
        return envio - cierre

    def test_al_mismo_servidor_el_turno_compartido_mantiene_la_pausa_de_su_escalon(self) -> None:
        """Medio segundo si respondió bien y un segundo tras una protesta, aunque la pausa entre fuentes sea menor."""
        self.assertLess(actualizar.PAUSA_ENTRE_FUENTES, red.PAUSA_DE_PARTIDA_S)
        self.assertAlmostEqual(self.hueco(X, protesta=False), red.PAUSA_DE_PARTIDA_S)
        self.assertAlmostEqual(self.hueco(X, protesta=True), ritmo_adaptativo.ESCALERA_S[1])

    def test_a_otro_servidor_solo_espera_la_pausa_entre_fuentes(self) -> None:
        """Un servidor que nadie ha consultado no hereda la espera de otro."""
        self.assertAlmostEqual(self.hueco(Y, protesta=False), actualizar.PAUSA_ENTRE_FUENTES)

    def test_el_control_de_pausas_cumple_con_la_pausa_por_omision_y_no_sin_ella(self) -> None:
        """Con los eventos de dos fuentes del mismo servidor: la pausa por omisión cumple; sin pausa, se incumple."""
        fin = datetime(2026, 11, 24, 3, 0, 10, tzinfo=UTC)

        def incumplidas(pausa: float) -> list[str]:
            inicio = fin + timedelta(seconds=pausa)
            descargas = [
                comparar_ciclos.Descarga("epa", fin - timedelta(seconds=10), fin),
                comparar_ciclos.Descarga("eaes", inicio, inicio + timedelta(seconds=10)),
            ]
            return list(comparar_ciclos.pausas_incumplidas(descargas))

        self.assertEqual(incumplidas(actualizar.PAUSA_ENTRE_FUENTES), [])
        self.assertEqual(incumplidas(0.0), ["servicios.ine.es: epa → eaes a 0.000 s"])


if __name__ == "__main__":
    unittest.main()
