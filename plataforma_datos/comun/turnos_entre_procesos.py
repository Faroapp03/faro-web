"""Turnos por servidor entre procesos: la pausa de cortesía se respeta aunque dos descargas corran a la vez.

Dentro de un proceso, `red.PausasPorDominio` ya separa dos consultas al mismo servidor. Cuando el ciclo descarga
varias fuentes a la vez, cada una corre en su propio proceso y esa memoria no se comparte. Esta pieza la lleva a disco:
cada servidor tiene un archivo en una carpeta común a los procesos del ciclo (la nombra la variable VARIABLE). Quien
consulta bloquea el archivo con `fcntl.flock`, lee la hora en que terminó la última consulta, espera lo que falte para
la pausa, consulta y, al soltarlo, escribe la hora de su fin. Así dos procesos nunca consultan el mismo servidor a la
vez y, entre el fin de una consulta y el principio de la siguiente, pasan al menos `pausa` segundos. Al tomar el turno
deja escrito EN_CURSO: si el proceso muere sin soltarlo (SIGKILL), el sistema suelta el cerrojo y el siguiente ve una
consulta sin fin, que cuenta como recién terminada: espera la pausa entera desde que la ve, por tarde que llegue.

Junto al archivo del turno, y bajo su mismo cerrojo, cada servidor tiene el de su ritmo (ritmo_adaptativo): su
escalón, hasta cuándo no se le pide nada y la espera que lleva acumulada. Así una protesta que recibe un proceso frena
también a los demás, y un ciclo nuevo, con su carpeta nueva, empieza en el primer escalón.

La hora es la de `time.monotonic`, que en Linux y en macOS cuenta desde el arranque del sistema y es la misma para
todos los procesos de la máquina. Un archivo recién creado (vacío) es un servidor aún no consultado en el ciclo. Un
contenido que no se entiende, o una hora posterior a la actual, cuenta como una consulta que acaba de terminar: se
espera la pausa entera, nunca menos.
"""

import fcntl
import hashlib
import math
import os
import time
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

from plataforma_datos.comun.ritmo_adaptativo import PlazoSinEnvio, RitmoDelServidor, ServidorAplazado

VARIABLE = "FARO_TURNOS_ENTRE_PROCESOS"
BYTES_DE_LA_HORA = 64  # una hora escrita con repr(float) cabe de sobra
EN_CURSO = b"en-curso"  # una toma sin fin anotado: su consulta pudo terminar en cualquier momento
BYTES_DEL_RITMO = 4096  # el JSON de un ritmo ocupa menos de doscientos bytes
SONDEO_DEL_CERROJO_S = 0.05  # con plazo, cada cuánto se vuelve a pedir un cerrojo que tiene otro proceso


@dataclass
class TurnoTomado:
    """El turno de un servidor: su ritmo compartido, que se guarda al soltarlo, y lo que se esperó para tomarlo."""

    ritmo: RitmoDelServidor
    esperado_s: float


class TurnosEntreProcesos:
    """Reparte el turno de cada servidor entre todos los procesos que comparten una carpeta.

    El reloj y la espera se inyectan para probar los turnos sin esperar de verdad; por omisión son `time.monotonic` y
    `time.sleep`.
    """

    def __init__(
        self,
        carpeta: Path,
        reloj: Callable[[], float] = time.monotonic,
        dormir: Callable[[float], None] = time.sleep,
    ) -> None:
        self.carpeta = carpeta
        self._reloj = reloj
        self._dormir = dormir

    def archivo(self, dominio: str) -> Path:
        """El archivo del turno de un servidor; el nombre es su huella, sin caracteres del dominio en la ruta.

        Returns:
            La ruta del archivo dentro de la carpeta común.
        """
        return self.carpeta / f"{hashlib.sha256(dominio.encode()).hexdigest()[:32]}.turno"

    def archivo_del_ritmo(self, dominio: str) -> Path:
        """El archivo del ritmo de un servidor, junto al de su turno y con su misma huella.

        Returns:
            La ruta del archivo dentro de la carpeta común.
        """
        return self.archivo(dominio).with_suffix(".ritmo")

    @contextmanager
    def turno(self, dominio: str, pausa: float, hasta: float | None = None) -> Iterator[TurnoTomado]:
        """Espera el turno del servidor, lo conserva mientras dura la consulta y anota su fin al soltarlo.

        La pausa es la mayor entre la que pide quien consulta y la del escalón compartido, y nunca se envía antes de
        un aplazamiento compartido (`RitmoDelServidor.no_antes_de`, como mucho TOPE_RETRY_AFTER_S). El aplazamiento
        se duerme con el cerrojo suelto, para no retener a los demás; la pausa, que es corta, con él tomado. Con
        `hasta`, tampoco la espera del cerrojo pasa del plazo.

        Yields:
            El turno con el ritmo compartido; ningún otro proceso consulta ese servidor hasta salir, y lo que cambie
            en el ritmo se guarda al soltarlo.

        Raises:
            OSError: Si la carpeta común no existe o no se puede usar: la consulta no se hace sin su turno.
            PlazoSinEnvio: Si esperar el cerrojo, el aplazamiento o la pausa pasaría de `hasta` (hora monotónica).
        """
        descriptor = os.open(self.archivo(dominio), os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
        try:
            del_ritmo = os.open(
                self.archivo_del_ritmo(dominio), os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600
            )
            try:
                ritmo, espera = self._tomar_sin_aplazamiento(descriptor, del_ritmo, hasta)
                espera += self._espera_del_turno(os.pread(descriptor, BYTES_DE_LA_HORA, 0), pausa, ritmo, hasta)
                self._anotar(descriptor, EN_CURSO)  # por si este proceso muere en la consulta, sin llegar a soltarlo
                try:
                    yield TurnoTomado(ritmo, espera)
                finally:
                    try:
                        self._anotar(del_ritmo, ritmo.a_bytes())
                    finally:
                        self._anotar(descriptor, repr(self._reloj()).encode())
            finally:
                os.close(del_ritmo)
        finally:
            os.close(descriptor)  # cerrar el descriptor suelta el cerrojo

    def _tomar_sin_aplazamiento(
        self, descriptor: int, del_ritmo: int, hasta: float | None
    ) -> tuple[RitmoDelServidor, float]:
        """Toma el cerrojo cuando el servidor ya no está aplazado; el aplazamiento se duerme con el cerrojo suelto.

        Returns:
            El ritmo leído con el cerrojo tomado y los segundos esperados.

        Raises:
            PlazoSinEnvio: Si el cerrojo o el aplazamiento pasarían de `hasta`.
            ServidorAplazado: Si el servidor se rindió y su aplazamiento no ha vencido: ni se espera ni se envía.
        """
        esperado = 0.0
        while True:
            esperado += self._bloquear(descriptor, hasta)
            ritmo = RitmoDelServidor.desde_bytes(os.pread(del_ritmo, BYTES_DEL_RITMO, 0))
            ritmo.exigir_contenido_elegible(self._reloj())
            if ritmo.acotar_aplazamiento(self._reloj()):
                self._anotar(del_ritmo, ritmo.a_bytes())  # recortado para todos, no solo para esta espera
            aplazada = ritmo.espera_aplazada(self._reloj())
            if aplazada <= 0:
                return ritmo, esperado
            if ritmo.rendido:
                raise ServidorAplazado("El servidor pidió no recibir peticiones durante un tiempo que aún no ha pasado")
            fcntl.flock(descriptor, fcntl.LOCK_UN)
            if hasta is not None and self._reloj() + aplazada > hasta:
                raise PlazoSinEnvio("El servidor está aplazado más allá del plazo de la petición")
            self._dormir(aplazada)
            esperado += aplazada

    def _bloquear(self, descriptor: int, hasta: float | None) -> float:
        """Toma el cerrojo; con `hasta`, lo pide sin bloquear cada SONDEO_DEL_CERROJO_S hasta el plazo.

        Returns:
            Los segundos esperados por el cerrojo con plazo (0 sin plazo: la espera bloqueada no se mide).

        Raises:
            PlazoSinEnvio: Si otro proceso lo retiene pasado `hasta`.
        """
        if hasta is None:
            fcntl.flock(descriptor, fcntl.LOCK_EX)
            return 0.0
        esperado = 0.0
        while True:
            try:
                fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                restante = hasta - self._reloj()
                if restante <= 0:
                    raise PlazoSinEnvio("Otro proceso retiene el turno del servidor pasado el plazo") from None
                self._dormir(min(SONDEO_DEL_CERROJO_S, restante))
                esperado += min(SONDEO_DEL_CERROJO_S, restante)
            else:
                return esperado

    def _espera_del_turno(self, contenido: bytes, pausa: float, ritmo: RitmoDelServidor, hasta: float | None) -> float:
        """Espera, con el cerrojo tomado, lo que falta para la pausa, si cabe en el plazo.

        Returns:
            Los segundos esperados.

        Raises:
            PlazoSinEnvio: Si la espera pasaría de `hasta`.
        """
        espera = max(self._espera(contenido, max(pausa, ritmo.pausa)), 0.0)
        if hasta is not None and self._reloj() + espera > hasta:
            raise PlazoSinEnvio("Esperar el turno del servidor pasaría del plazo de la petición")
        if espera > 0:
            self._dormir(espera)
        return espera

    @staticmethod
    def _anotar(descriptor: int, contenido: bytes) -> None:
        # Primero se escribe y después se recorta: un corte entre las dos deja restos que no se entienden (pausa
        # entera), nunca un archivo vacío, que diría «servidor aún no consultado».
        os.pwrite(descriptor, contenido, 0)
        os.ftruncate(descriptor, len(contenido))

    def _espera(self, contenido: bytes, pausa: float) -> float:
        """Los segundos que faltan para la pausa desde la última consulta anotada.

        Returns:
            0 si el servidor aún no se consultó en el ciclo; la pausa entera si la consulta anterior no anotó su fin
            (EN_CURSO), si la hora no se entiende o si es futura.
        """
        if not contenido:
            return 0.0
        if contenido == EN_CURSO:
            return pausa
        try:
            anterior = float(contenido.decode("ascii"))
        except (UnicodeDecodeError, ValueError):
            return pausa
        ahora = self._reloj()
        if not math.isfinite(anterior) or anterior > ahora:
            return pausa
        return anterior + pausa - ahora


def turnos_del_entorno(entorno: Mapping[str, str] = os.environ) -> TurnosEntreProcesos | None:
    """Los turnos del ciclo si quien lanza el proceso le dio una carpeta común; si no, ninguno.

    Returns:
        Los turnos sobre la carpeta de VARIABLE, o None si no está definida (una sola descarga a la vez).
    """
    carpeta = entorno.get(VARIABLE)
    return TurnosEntreProcesos(Path(carpeta)) if carpeta else None
