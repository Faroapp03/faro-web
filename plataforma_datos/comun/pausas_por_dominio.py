"""Pausas por servidor dentro de un proceso: el turno de cada consulta y el ritmo adaptativo de su servidor.

`red` crea una sola instancia para todas las descargas del proceso (`red.PAUSAS`); esta pieza solo la define.
"""

import time
from collections.abc import Callable, Iterator
from contextlib import ExitStack, contextmanager
from contextvars import ContextVar
from datetime import UTC, datetime
from http import HTTPStatus
from threading import RLock
from urllib.parse import urlparse

from plataforma_datos.comun.nucleo import ContenidoPendiente, FormatoInesperado
from plataforma_datos.comun.registro_de_peticiones import RegistroDePeticiones
from plataforma_datos.comun.ritmo_adaptativo import (
    CAIDAS,
    MOTIVOS_SIN_PROTESTA,
    SIN_RESPUESTA,
    TOPE_RETRY_AFTER_S,
    IntentosDeLaPeticion,
    PlazoSinEnvio,
    PlazoTrasRedireccion,
    RegistroDelRitmo,
    RegistroDelServidor,
    RitmoDelServidor,
    ServidorAplazado,
    decidir_tras_la_falla,
    fecha_de_retry_after,
    segundos_de_retry_after,
)
from plataforma_datos.comun.turnos_entre_procesos import TurnosEntreProcesos


def dominio_de(url: str) -> str:
    """Normaliza el hostname, compartiendo el turno entre esquemas, puertos e IDN equivalentes.

    Returns:
        El hostname ASCII, sin punto final.

    Raises:
        FormatoInesperado: Si la URL no identifica un host.
    """
    try:
        nombre = urlparse(url).hostname
        if nombre and (normalizado := nombre.encode("idna").decode("ascii").lower().rstrip(".")):
            return normalizado
    except (UnicodeError, ValueError) as error:
        raise FormatoInesperado("La dirección no identifica un dominio web válido.") from error
    raise FormatoInesperado("La dirección no identifica un dominio web válido.")


class PausasPorDominio:
    """Serializa consultas del proceso y separa dos intentos al mismo hostname la pausa de su escalón.

    Cada servidor lleva su ritmo (ritmo_adaptativo): empieza en el primer escalón, solo sube cuando pide ir más
    despacio y, mientras no proteste, baja un paso cada pocas respuestas correctas seguidas, hasta la pausa mínima. Al
    cerrar cada consulta se anota en su ritmo si la respuesta fue correcta. El reloj y la espera se inyectan: con
    `PausasPorDominio(lambda: 0.0, lambda _segundos: None)` una prueba conserva los turnos y su orden sin esperar de
    verdad. Con `turnos`, cada consulta toma además el turno de su
    servidor entre procesos (turnos_entre_procesos), con su ritmo compartido, y lo suelta al cerrarse o al saltar a
    otro servidor: nunca tiene dos a la vez, así que dos procesos no pueden quedar esperándose el uno al otro. Con una
    carpeta de turnos, el registro del ritmo de este proceso se deja en ella al cerrar cada consulta, y cada intento
    de una consulta a una fuente se anota en el registro de peticiones del ciclo (registro_de_peticiones).
    """

    def __init__(
        self,
        reloj: Callable[[], float] | None = None,
        dormir: Callable[[float], None] | None = None,
        turnos: TurnosEntreProcesos | None = None,
    ) -> None:
        self._reloj = reloj if reloj is not None else lambda: time.monotonic()
        self._dormir = dormir if dormir is not None else lambda segundos: time.sleep(segundos)
        self._turnos = turnos
        self._carpeta_del_registro = turnos.carpeta if isinstance(turnos, TurnosEntreProcesos) else None
        self._turno_abierto = ExitStack()  # el turno entre procesos de la consulta en curso, si hay turnos
        self._ultimas: dict[str, float] = {}
        self._ritmos: dict[str, RitmoDelServidor] = {}
        self.registro = RegistroDelRitmo()
        self.peticiones = RegistroDePeticiones(self._carpeta_del_registro)
        self._detalle: tuple[str | None, int] = (None, 1)  # el método y el número de intento de la consulta en curso
        self._salto = 0  # los saltos de redirección de la consulta en curso
        self._actual = ""  # el servidor del intento en curso
        self._codigo: int | str | None = None  # lo que respondió ese servidor en el intento en curso, si se anotó
        self._pausa_fija: float | None = None  # la pausa de la consulta en curso si no sigue la escalera
        self._cerrojo = RLock()
        self._visitados: ContextVar[set[str] | None] = ContextVar("dominios_de_la_consulta", default=None)

    def ritmo(self, url: str) -> RitmoDelServidor:
        """El ritmo que este proceso conoce del servidor de una dirección.

        Returns:
            Su ritmo; uno nuevo, en el primer escalón, si aún no se le ha consultado. Ningún texto externo (tampoco un
            robots.txt) fija el ritmo: solo las respuestas del propio servidor lo suben.
        """
        dominio = dominio_de(url)
        if dominio not in self._ritmos:
            self._ritmos[dominio] = RitmoDelServidor()
        return self._ritmos[dominio]

    def _esperar(self, url: str, hasta: float | None) -> None:
        """Reserva el siguiente intento; el llamador mantiene el cerrojo.

        Raises:
            PlazoSinEnvio: Si la espera pasaría de `hasta`: no se espera.
            ServidorAplazado: Si el servidor se rindió y su aplazamiento no ha vencido: no se espera ni se envía.
        """
        dominio = dominio_de(url)
        ritmo = self.ritmo(url)
        ahora = self._reloj()
        fija = self._pausa_fija
        # Un cliente propio fuera de las fuentes (pausa fija) ni sigue la escalera ni cuenta en los registros.
        registro = self.registro.de(dominio) if fija is None else RegistroDelServidor()
        if fija is None:
            metodo, intento = self._detalle
            datos = {"metodo": metodo, "intento": intento, "salto": self._salto, "enviada": False}
            self.peticiones.empezar(
                url, dominio, {**datos, "espera_previa_s": 0.0, "escalon_antes_s": ritmo.pausa}, ahora
            )
        try:
            esperado = self._tomar_turno(dominio, ritmo, registro, hasta)
        except (PlazoSinEnvio, ServidorAplazado) as error:
            self._cerrar_intento(dominio, error=type(error).__name__, decision="no-enviada")
            raise
        ritmo = self._ritmos[dominio]
        # La duración del intento se cuenta desde que puede salir, sin la espera previa.
        self.peticiones.anotar(
            enviada=True, espera_previa_s=round(esperado, 3), escalon_antes_s=ritmo.pausa, inicio=self._reloj()
        )
        registro.peticiones += 1
        self._actual, self._codigo = dominio, None
        self._ultimas[dominio] = self._reloj()
        visitados = self._visitados.get()
        if visitados is not None:
            visitados.add(dominio)

    def _tomar_turno(
        self, dominio: str, ritmo: RitmoDelServidor, registro: RegistroDelServidor, hasta: float | None
    ) -> float:
        """Espera la pausa o el aplazamiento del servidor y toma su turno entre procesos, si hay turnos.

        Returns:
            Los segundos esperados antes de poder enviar.

        Raises:
            PlazoSinEnvio: Si la espera pasaría de `hasta`: no se espera.
            ServidorAplazado: Si el servidor se rindió y su aplazamiento no ha vencido: no se espera ni se envía.
        """
        ahora, fija = self._reloj(), self._pausa_fija
        pausa, aplazada = (ritmo.pausa, self._aplazamiento(dominio, ritmo, ahora)) if fija is None else (fija, 0.0)
        anterior = self._ultimas.get(dominio)
        espera = max(aplazada, 0.0 if anterior is None else anterior + pausa - ahora)
        if hasta is not None and ahora + espera > hasta:
            raise PlazoSinEnvio("Esperar al servidor pasaría del plazo de la petición")
        if espera > 0:
            self._dormir(espera)
        try:
            if self._turnos is not None:
                tomado = self._turno_abierto.enter_context(self._turnos.turno(dominio, pausa, hasta))
                tomado.ritmo.escalon = max(tomado.ritmo.escalon, ritmo.escalon)  # el escalón nunca baja en el ciclo
                self._ritmos[dominio] = tomado.ritmo
                espera += tomado.esperado_s
        except ServidorAplazado:
            registro.sin_reintento["servidor-aplazado"] += 1
            raise
        finally:
            # Una sola espera por petición: la de este proceso y la del turno compartido, juntas.
            registro.anotar_espera(espera, pausa if fija is None else None)
        return espera

    def _cerrar_intento(self, dominio: str, **campos: object) -> None:
        """Escribe en el registro de peticiones el intento abierto, con el ritmo en que queda su servidor."""
        ritmo, ahora = self._ritmos.get(dominio, RitmoDelServidor()), self._reloj()
        self.peticiones.cerrar(
            ahora,
            escalon_despues_s=ritmo.pausa,
            rendido=ritmo.rendido,
            aplazado=campos.get("error") == ServidorAplazado.__name__
            or max(ritmo.no_antes_de, ritmo.contenido_pendiente_hasta) > ahora,
            **campos,
        )

    def _aplazamiento(self, dominio: str, ritmo: RitmoDelServidor, ahora: float) -> float:
        """Lo que falta para el aplazamiento del servidor, como mucho TOPE_RETRY_AFTER_S.

        Returns:
            Los segundos.

        Raises:
            ServidorAplazado: Si el servidor se rindió y su aplazamiento no ha vencido: no se espera ni se envía.
        """
        ritmo.exigir_contenido_elegible(ahora)
        ritmo.acotar_aplazamiento(ahora)
        aplazada = ritmo.espera_aplazada(ahora)
        if ritmo.rendido and aplazada > 0:
            self.registro.de(dominio).sin_reintento["servidor-aplazado"] += 1
            raise ServidorAplazado(f"{dominio} pidió no recibir peticiones durante un tiempo que aún no ha pasado")
        return aplazada

    def anotar_codigo(
        self, codigo: int | str, error: BaseException | None = None, *, retry_after_s: float | None = None
    ) -> None:
        """Anota en el registro lo que respondió el servidor del intento en curso (o SIN_RESPUESTA y su error)."""
        self._codigo = codigo
        self.registro.de(self._actual).codigos[str(codigo)] += 1
        if type(codigo) is int:
            self.peticiones.anotar(codigo=codigo, retry_after_s=retry_after_s)
        elif error is not None:
            causa = getattr(error, "reason", None)
            self.peticiones.anotar(error=type(causa if isinstance(causa, BaseException) else error).__name__)

    @contextmanager
    def respuesta_recibida(self, codigo: int, retry_after: str | None) -> Iterator[None]:
        """Registra estado y plazo del servidor aun cuando la validación del lector rechace el cuerpo.

        Yields:
            El control al lector de esa respuesta, dentro del turno del dominio.

        Raises:
            ContenidoPendiente: Conserva la causa del lector y, para un 202 con plazo, fija la primera fecha elegible.
        """
        recibida = datetime.now(UTC) if codigo == HTTPStatus.ACCEPTED and retry_after else None
        self.anotar_codigo(codigo, retry_after_s=segundos_de_retry_after(retry_after, recibida))
        try:
            yield
        except ContenidoPendiente as error:
            if recibida is not None and retry_after:
                segundos, elegible = fecha_de_retry_after(retry_after, recibida)
                if segundos and elegible:
                    ritmo = self._ritmos[self._actual]
                    restante = max(0, (elegible - datetime.now(UTC)).total_seconds())
                    ritmo.contenido_pendiente_hasta = max(ritmo.contenido_pendiente_hasta, self._reloj() + restante)
                    self.peticiones.anotar(retry_after_s=segundos)
                    raise ContenidoPendiente(f"{error}. Primer envío elegible: {elegible.isoformat()}") from error
            raise

    def anotar_bytes(self, cantidad: int) -> None:
        """Anota en el registro de peticiones los bytes leídos de la respuesta del intento en curso."""
        self.peticiones.anotar(bytes=cantidad)

    def _anotar_racha(self, completa: bool) -> None:
        """Lleva al ritmo del servidor del intento que se cierra, con su turno aún abierto, cómo acabó.

        Solo una respuesta 2xx leída entera cuenta para bajar. Una web caída (sin respuesta o un código de CAIDAS)
        devuelve al servidor a la pausa de su escalón; cualquier otra cosa corta la racha. La protesta ya subió el
        escalón al decidirse y con él se perdió lo bajado.
        """
        ritmo = self._ritmos.get(self._actual)
        if ritmo is None:
            return
        codigo = self._codigo
        if completa and type(codigo) is int and HTTPStatus.OK <= codigo < HTTPStatus.MULTIPLE_CHOICES:
            ritmo.acreditar_respuesta_correcta()
        elif codigo == SIN_RESPUESTA or codigo in CAIDAS:
            ritmo.volver_a_la_partida()
        else:
            ritmo.cortar_racha()

    def decidir(
        self, codigo: int | None, retry_after_s: float | None, intentos: IntentosDeLaPeticion, restante_s: float | None
    ) -> float | None:
        """Aplica la escalera a la falla del intento en curso; con el turno aún abierto, el cambio se comparte.

        Returns:
            Los segundos que el servidor queda aplazado antes de repetir, o None si la falla se propaga.
        """
        ritmo, registro = self._ritmos[self._actual], self.registro.de(self._actual)
        decision = decidir_tras_la_falla(ritmo, intentos, codigo, retry_after_s, restante_s)
        if decision.motivo not in MOTIVOS_SIN_PROTESTA:
            registro.anotar_protesta(retry_after_s)
        self.peticiones.anotar(retry_after_s=retry_after_s, decision=decision.motivo, espera_s=decision.espera)
        if decision.espera is None:
            if decision.motivo != "definitiva":
                registro.sin_reintento[decision.motivo] += 1
            if decision.aplazamiento_s is not None:
                # La protesta no se repite: nada hasta que venza lo que pidió (rendido sin pedirlo, el tope).
                ritmo.aplazar(self._reloj() + min(decision.aplazamiento_s, TOPE_RETRY_AFTER_S))
            return None
        registro.reintentos += 1
        ritmo.aplazar(self._reloj() + decision.espera)
        return decision.espera

    @contextmanager
    def consulta(
        self,
        url: str,
        hasta: float | None = None,
        pausa_fija: float | None = None,
        detalle: tuple[str | None, int] = (None, 1),
    ) -> Iterator[None]:
        """Mantiene la serie hasta terminar/cerrar o fallar; el siguiente intento también espera tras un error.

        Con `pausa_fija`, la consulta y sus saltos esperan esa pausa y no la del escalón del servidor: es la de los
        clientes propios que no consultan fuentes (almacén, mantenimiento, dependencias). `detalle` es el método y el
        número de intento de la petición, para el registro de peticiones.

        Yields:
            El turno de esta consulta, incluidas sus redirecciones.

        Raises:
            FormatoInesperado: Si un control intenta descargar de nuevo antes de cerrar la consulta actual.
        """
        if self._visitados.get() is not None:
            raise FormatoInesperado("No se admite otra descarga dentro de una consulta web todavía abierta.")
        with self._cerrojo:
            visitados: set[str] = set()
            anterior = self._visitados.set(visitados)
            self._pausa_fija, self._detalle, self._salto = pausa_fija, detalle, 0
            self._actual, self._codigo = "", None  # sin turno tomado no hay servidor al que anotarle nada
            completa, error = False, None
            try:
                self._esperar(url, hasta)
                yield
                completa = True
            except BaseException as fallo:
                error = type(fallo).__name__
                raise
            finally:
                self._pausa_fija = None
                try:
                    fin = self._reloj()
                    for dominio in visitados:
                        self._ultimas[dominio] = fin
                    if pausa_fija is None:  # un cliente propio con pausa fija ni baja ni corta la racha de nadie
                        self._anotar_racha(completa)
                    self._cerrar_intento(self._actual, **self._desenlace(error))  # si hay un intento abierto
                    self._turno_abierto.close()
                    if self._carpeta_del_registro is not None:
                        self.registro.escribir(self._carpeta_del_registro, self._ritmos, fin)
                finally:
                    self._visitados.reset(anterior)  # aunque soltar el turno falle, la siguiente consulta puede abrirse

    def _desenlace(self, error: str | None) -> dict[str, object]:
        """Lo que falta por anotar del intento que se cierra, si el ritmo no decidió nada sobre él.

        Returns:
            La decisión («correcta» si se leyó entera) y la clase del error que lo interrumpió, si no hay otra.
        """
        actual = self.peticiones.actual
        if actual is None or actual.decision is not None:
            return {}
        if error is None:
            return {"decision": "correcta"}
        return {"decision": "interrumpida", "error": actual.error or error}

    def redireccion(self, origen: str, destino: str, hasta: float | None = None) -> None:
        """Registra el cierre anterior y reserva el siguiente intento dentro de una consulta propia.

        Raises:
            FormatoInesperado: Si no hay un turno activo o el origen no participó en él.
            PlazoTrasRedireccion: Si la espera del destino pasaría de `hasta`: no se espera ni se envía el salto,
                pero el primero ya salió a la red.
        """
        visitados = self._visitados.get()
        if visitados is None or dominio_de(origen) not in visitados:
            raise FormatoInesperado("La siguiente petición exige un turno activo que incluya su origen.")
        with self._cerrojo:
            self._ultimas[dominio_de(origen)] = self._reloj()
            if self._pausa_fija is None and (ritmo := self._ritmos.get(dominio_de(origen))) is not None:
                ritmo.cortar_racha()  # una redirección no es una respuesta correcta leída entera
            if self._pausa_fija is None:
                self._cerrar_intento(dominio_de(origen), decision="redireccion")
                self._salto += 1
            self._turno_abierto.close()  # el origen ya respondió: su turno se suelta antes de pedir el del destino
            try:
                self._esperar(destino, hasta)
            except PlazoSinEnvio as error:
                raise PlazoTrasRedireccion("El plazo se agotó esperando el turno de la redirección") from error
