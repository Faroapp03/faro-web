"""Ritmo adaptativo por servidor: una escalera de pausas que solo sube cuando el servidor pide ir más despacio.

Cada servidor (hostname) empieza el ciclo en el primer escalón, 0,5 s entre el fin de una petición y el principio de
la siguiente. Solo sube por una señal explícita: 429, 503 con Retry-After o 403 (protesta). La latencia no cuenta: un
archivo grande o una lentitud puntual no cambian la pausa. Cada protesta sube al menos un escalón, y más si su
Retry-After pide más; un escalón subido nunca baja dentro del ciclo. La segunda protesta en el último
escalón deja al servidor rendido para el ciclo: desde ahí ninguna falla suya espera ni se repite y, mientras no vence
el Retry-After con que se rindió (o TOPE_RETRY_AFTER_S si se rindió sin darlo), no se le envía nada
(ServidorAplazado). Una protesta que no se repite deja igualmente aplazado al servidor lo que pide su Retry-After: la
siguiente petición espera a que venza. Una web caída (sin conexión,
tiempo agotado, 500, 502, 504 o 503 sin Retry-After) no cambia la pausa ni se repite: la repetición de la fuente es
cosa del orquestador. 404, 410 y los demás códigos son respuestas definitivas.

Por debajo de la pausa de partida hay una bajada: un servidor que no ha protestado en el ciclo baja un paso cada
CORRECTAS_PARA_BAJAR respuestas correctas seguidas (2xx leídas enteras), hasta PAUSA_MINIMA_S. Cualquier otra respuesta
corta la racha; una web caída devuelve además al servidor a la pausa de partida, y una protesta lo saca de la bajada
para el resto del ciclo: sube desde el primer escalón, como si nunca hubiera bajado.

Nada se repite sin fin: un servidor recibe como mucho MAX_REINTENTOS reintentos en el ciclo (y una petición, como
mucho esos); un 403 se repite una sola vez por petición, y la espera acumulada de un servidor no pasa de
TOPE_DE_ESPERA_S.

Esta pieza decide; no abre conexiones ni duerme. `red.PausasPorDominio` guarda el ritmo en el proceso y
`turnos_entre_procesos` lo comparte en disco entre los procesos del ciclo, bajo el cerrojo del turno del servidor.
"""

import json
import math
import os
from collections import Counter
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.error import URLError

# El mínimo entre dos peticiones al mismo servidor, en segundos. Este es el único lugar donde se fija: de aquí salen los
# pasos de la bajada, lo reexporta `red` y lo usa el control de pausas (`comparar_ciclos.pausas_incumplidas`). Con el
# valor de la pausa de partida (ESCALERA_S[0]) no hay bajada y ningún servidor recibe peticiones más seguidas que esa.
PAUSA_MINIMA_S = 0.2
# Pausas de la escalera de protestas, en segundos, de menos a más; la primera es la de partida de cada servidor.
ESCALERA_S = (0.5, 1.0, 1.5, 2.0)
# Pausas intermedias de la bajada, entre la de partida y la mínima; las que no caen entre las dos no se usan.
INTERMEDIAS_DE_LA_BAJADA_S = (0.3,)
# Respuestas correctas seguidas con las que un servidor que no ha protestado en el ciclo baja un paso.
CORRECTAS_PARA_BAJAR = 3
PRIMER_ESCALON = 0
ULTIMO_ESCALON = len(ESCALERA_S) - 1
PROHIBIDO = 403
NO_DISPONIBLE = 503
# Códigos con los que el servidor pide ir más despacio; 503 solo si trae Retry-After (sin él, la web está caída).
PROTESTAS = frozenset({429, PROHIBIDO, NO_DISPONIBLE})
# Códigos de una web caída: la pausa no cambia y la falla se propaga; la fuente la repite el orquestador.
CAIDAS = frozenset({500, 502, NO_DISPONIBLE, 504})
# Lo que se hace caso como mucho a un Retry-After: un servidor no puede parar el ciclo más de cinco minutos.
TOPE_RETRY_AFTER_S = 300.0
# Reintentos de un servidor en todo el ciclo, y por tanto también de una misma petición.
MAX_REINTENTOS = 3
# Protestas ya en el último escalón con las que el servidor queda rendido para el ciclo: una suelta se repite.
PROTESTAS_PARA_RENDIRSE = 2
# Espera por reintentos que acumula como mucho un servidor en el ciclo, entre todos los procesos: diez minutos.
TOPE_DE_ESPERA_S = 600.0
# Lo que se anota como código cuando no llegó respuesta (sin conexión o tiempo agotado).
SIN_RESPUESTA = "sin-respuesta"
# Sufijo de los registros por proceso en la carpeta de turnos del ciclo.
SUFIJO_DEL_REGISTRO = ".ritmo.json"
# Por debajo de esto, lo esperado antes de enviar se suma pero no cuenta como una espera (son ajustes del reloj).
ESPERA_APRECIABLE_S = 0.01
# Cuántos Retry-After de un servidor se listan en el registro; sus protestas se cuentan todas.
MAX_RETRY_AFTER_ANOTADOS = 20
# Los motivos con que se propaga una falla que no es una protesta.
MOTIVOS_SIN_PROTESTA = frozenset({"web-caida", "definitiva"})


def pasos_de_la_bajada(minima_s: float, partida_s: float) -> tuple[float, ...]:
    """Las pausas por debajo de la de partida, de más a menos, hasta la mínima.

    Returns:
        Las intermedias que caben y, al final, la mínima; ninguna si la mínima es la de partida.

    Raises:
        ValueError: Si la mínima no es positiva o pasa de la de partida: la bajada nunca puede subir la pausa.
    """
    if not 0 < minima_s <= partida_s:
        raise ValueError("La pausa mínima debe ser positiva y no pasar de la de partida")
    if minima_s == partida_s:
        return ()
    intermedias = sorted((pausa for pausa in INTERMEDIAS_DE_LA_BAJADA_S if minima_s < pausa < partida_s), reverse=True)
    return (*intermedias, minima_s)


BAJADA_S = pasos_de_la_bajada(PAUSA_MINIMA_S, ESCALERA_S[0])


class PlazoSinEnvio(TimeoutError):
    """El turno consumió el plazo antes de salir a la red."""


class PlazoTrasRedireccion(TimeoutError):
    """El plazo se agotó esperando el turno de una redirección, cuando el primer salto ya había salido a la red."""


class ServidorAplazado(URLError):
    """El servidor se rindió y su aplazamiento no ha vencido: la petición no sale, como si no hubiera red."""


@dataclass
class RitmoDelServidor:
    """El escalón de un servidor, hasta cuándo no se le pide nada y lo que lleva esperado por reintentos."""

    escalon: int = PRIMER_ESCALON
    no_antes_de: float = 0.0  # hora monotónica antes de la que no se le envía otra petición
    espera_acumulada_s: float = 0.0  # suma de las esperas de reintento concedidas en el ciclo
    protestas_arriba: int = 0  # protestas recibidas ya en el último escalón
    reintentos: int = 0  # reintentos concedidos al servidor en el ciclo
    bajada: int = 0  # pasos bajados desde la pausa de partida; solo cuenta en el primer escalón
    correctas: int = 0  # respuestas correctas seguidas desde el último paso de bajada

    contenido_pendiente_hasta: float = 0.0  # hora monotónica de elegibilidad tras un HTTP 202 rechazado

    def exigir_contenido_elegible(self, ahora: float) -> None:
        """Impide otra petición antes de que el contenido pendiente sea elegible.

        Raises:
            ServidorAplazado: Si el plazo del 202 sigue vigente; otras fuentes pueden continuar.
        """
        if self.contenido_pendiente_hasta > ahora:
            restante = math.ceil(self.contenido_pendiente_hasta - ahora)
            raise ServidorAplazado(f"Respuesta 202 pendiente: faltan {restante} s hasta el primer envío elegible")

    @property
    def pausa(self) -> float:
        """Los segundos de su escalón actual o, si no ha protestado y ha bajado, los de su paso de bajada."""
        if self.escalon == PRIMER_ESCALON and 0 < self.bajada <= len(BAJADA_S):
            return BAJADA_S[self.bajada - 1]
        return ESCALERA_S[self.escalon]

    def subir(self, retry_after_s: float | None) -> None:
        """Sube al menos un escalón, y hasta el menor que cubre su Retry-After si pide más; en el último se queda.

        Lo bajado se pierde: la subida parte del primer escalón y, fuera de él, el servidor ya no vuelve a bajar.
        """
        cubre = PRIMER_ESCALON if retry_after_s is None else escalon_que_cubre(retry_after_s)
        self.escalon = min(max(self.escalon + 1, cubre), ULTIMO_ESCALON)
        self.bajada, self.correctas = 0, 0

    def acreditar_respuesta_correcta(self) -> None:
        """Cuenta una respuesta 2xx leída entera; con CORRECTAS_PARA_BAJAR seguidas baja un paso, hasta la mínima.

        Solo baja un servidor que sigue en el primer escalón: una protesta lo saca de la bajada para todo el ciclo.
        """
        if self.escalon != PRIMER_ESCALON or self.bajada >= len(BAJADA_S):
            self.correctas = 0
            return
        self.correctas += 1
        if self.correctas >= CORRECTAS_PARA_BAJAR:
            self.bajada, self.correctas = self.bajada + 1, 0

    def cortar_racha(self) -> None:
        """Una respuesta que no es correcta (o una lectura rota) vuelve a empezar la cuenta para bajar."""
        self.correctas = 0

    def volver_a_la_partida(self) -> None:
        """Una web caída retira lo bajado: el servidor vuelve a la pausa de su escalón, sin cambiar de escalón."""
        self.bajada, self.correctas = 0, 0

    def espera_aplazada(self, ahora: float) -> float:
        """Lo que falta para el aplazamiento, nunca más de TOPE_RETRY_AFTER_S.

        Un archivo compartido con una hora lejanísima no para el ciclo.

        Returns:
            Los segundos, entre 0 y TOPE_RETRY_AFTER_S.
        """
        return min(max(self.no_antes_de - ahora, 0.0), TOPE_RETRY_AFTER_S)

    def acotar_aplazamiento(self, ahora: float) -> bool:
        """Recorta un aplazamiento a TOPE_RETRY_AFTER_S desde ahora; ningún archivo compartido para más el ciclo.

        Returns:
            Si había que recortarlo (y hay que guardarlo de nuevo).
        """
        if self.no_antes_de <= ahora + TOPE_RETRY_AFTER_S:
            return False
        self.no_antes_de = ahora + TOPE_RETRY_AFTER_S
        return True

    @property
    def espera_agotada(self) -> bool:
        """Si el servidor agotó su espera del ciclo: ninguna falla suya vuelve a esperar ni a repetirse."""
        return self.espera_acumulada_s >= TOPE_DE_ESPERA_S

    @property
    def rendido(self) -> bool:
        """Si el servidor protestó dos veces ya en el último escalón: su aplazamiento se respeta sin enviar."""
        return self.protestas_arriba >= PROTESTAS_PARA_RENDIRSE

    def rendir(self) -> None:
        """Agota la espera del servidor para el ciclo."""
        self.espera_acumulada_s = TOPE_DE_ESPERA_S

    def aplazar(self, hasta: float) -> None:
        """No se le pide nada antes de `hasta`; un aplazamiento anterior más largo se conserva."""
        self.no_antes_de = max(self.no_antes_de, hasta)

    def a_bytes(self) -> bytes:
        """El ritmo en JSON, para el archivo compartido.

        Returns:
            Los bytes que lee `desde_bytes`.
        """
        campos = {
            "escalon": self.escalon,
            "no_antes_de": self.no_antes_de,
            "contenido_pendiente_hasta": self.contenido_pendiente_hasta,
            "espera_acumulada_s": self.espera_acumulada_s,
            "protestas_arriba": self.protestas_arriba,
            "reintentos": self.reintentos,
            "bajada": self.bajada,
            "correctas": self.correctas,
        }
        return json.dumps(campos).encode("ascii")

    @classmethod
    def desde_bytes(cls, contenido: bytes) -> "RitmoDelServidor":
        """Lee el ritmo compartido de un servidor.

        Returns:
            Un ritmo nuevo si el archivo está vacío (servidor aún no consultado en el ciclo). Si no se entiende, el
            último escalón con el tope de espera ya agotado: el escalón nunca baja y, sin saber cuánto se esperó, lo
            prudente es no insistir más.
        """
        if not contenido:
            return cls()
        prudente = cls(ULTIMO_ESCALON, 0.0, TOPE_DE_ESPERA_S, PROTESTAS_PARA_RENDIRSE, MAX_REINTENTOS)
        try:
            datos = json.loads(contenido.decode("ascii"))
            escalon, no_antes_de, acumulada = datos["escalon"], datos["no_antes_de"], datos["espera_acumulada_s"]
            arriba, reintentos = datos["protestas_arriba"], datos["reintentos"]
            pendiente = datos.get("contenido_pendiente_hasta", 0.0)
            bajada, correctas = datos["bajada"], datos["correctas"]
        except (UnicodeDecodeError, ValueError, TypeError, KeyError):
            return prudente
        contadores = all(type(valor) is int and valor >= 0 for valor in (arriba, reintentos, bajada, correctas))
        valido = type(escalon) is int and PRIMER_ESCALON <= escalon <= ULTIMO_ESCALON and contadores
        if not (valido and _numero_finito(no_antes_de) and _numero_finito(acumulada) and acumulada >= 0):
            return prudente
        if (
            not _numero_finito(pendiente)
            or pendiente < 0
            or bajada > len(BAJADA_S)
            or correctas >= CORRECTAS_PARA_BAJAR
        ):
            return prudente
        return cls(
            escalon, float(no_antes_de), float(acumulada), arriba, reintentos, bajada, correctas, float(pendiente)
        )


def escalon_que_cubre(segundos: float) -> int:
    """El menor escalón cuya pausa llega a `segundos`; el último si ninguno llega.

    Returns:
        El número del escalón.
    """
    return next((numero for numero, pausa in enumerate(ESCALERA_S) if pausa >= segundos), ULTIMO_ESCALON)


def _numero_finito(valor: object) -> bool:
    return type(valor) in (int, float) and math.isfinite(valor)


def segundos_de_retry_after(
    valor: str | None, ahora: datetime | None = None, *, tope: float = TOPE_RETRY_AFTER_S
) -> float | None:
    """Lo que pide esperar una cabecera Retry-After, en segundos (RFC 9110 §10.2.3), con el tope de TOPE_RETRY_AFTER_S.

    Admite segundos enteros («120») o una fecha HTTP («Sun, 29 Nov 2026 08:00:00 GMT»); una fecha pasada es 0.

    Returns:
        Los segundos, o None si no hay cabecera o no es ninguna de las dos formas: cuenta como si no la trajera.
    """
    if valor is None:
        return None
    texto = valor.strip()
    if texto.isascii() and texto.isdigit():
        return min(float(texto), tope)
    try:
        fecha = parsedate_to_datetime(texto)
    except (TypeError, ValueError, OverflowError):
        return None
    if fecha.tzinfo is None:
        return None
    referencia = ahora if ahora is not None else datetime.now(UTC)
    return min(max((fecha - referencia).total_seconds(), 0.0), tope)


def fecha_de_retry_after(valor: str, recibida: datetime) -> tuple[float | None, datetime | None]:
    """Fecha elegible para una respuesta pendiente, aunque exceda el tope de espera activa del proceso.

    Returns:
        El intervalo completo y la fecha UTC desde la recepción; si excede el calendario, su último instante.
    """
    ultima = datetime.max.replace(tzinfo=UTC)
    limite = (ultima - recibida).total_seconds()
    segundos = segundos_de_retry_after(valor, recibida, tope=limite)
    if segundos is None:
        return None, None
    return segundos, ultima if segundos >= limite else recibida + timedelta(seconds=segundos)


@dataclass
class IntentosDeLaPeticion:
    """Lo que ya se reintentó una petición: el total y si ya se repitió tras un 403."""

    reintentable: bool
    reintentos: int = 0
    prohibido: bool = False


@dataclass(frozen=True)
class Decision:
    """Qué hacer tras una falla: esperar `espera` segundos y repetir, o propagarla (espera None), y por qué."""

    espera: float | None
    motivo: str
    # Si la protesta no se repite: cuánto no se le envía nada (su Retry-After o, rendido sin él, el tope).
    aplazamiento_s: float | None = None


def decidir_tras_la_falla(
    ritmo: RitmoDelServidor,
    intentos: IntentosDeLaPeticion,
    codigo: int | None,
    retry_after_s: float | None,
    restante_s: float | None = None,
) -> Decision:
    """Aplica la escalera a una falla y dice si repetir la petición y tras cuánto.

    Solo una protesta se repite, y sube el escalón aunque no se repita. La espera concedida se suma a la del servidor;
    ninguna lo lleva por encima de TOPE_DE_ESPERA_S ni pasa del plazo de la petición.

    Args:
        ritmo: El ritmo del servidor que respondió; sube si protesta.
        intentos: Los reintentos de la petición; se anota el que se concede.
        codigo: El código HTTP, o None si no llegó respuesta (sin conexión o tiempo agotado).
        retry_after_s: Lo que pide su Retry-After, ya con tope, o None si no lo trae.
        restante_s: Lo que queda del plazo de la petición, o None si no tiene.

    Returns:
        La decisión: la espera y su motivo, o espera None y por qué la falla se propaga.
    """
    protesta = codigo in PROTESTAS and not (codigo == NO_DISPONIBLE and retry_after_s is None)
    if not protesta:
        return Decision(None, "web-caida" if codigo is None or codigo in CAIDAS else "definitiva")
    if ritmo.escalon == ULTIMO_ESCALON:
        ritmo.protestas_arriba += 1
    ritmo.subir(retry_after_s)
    motivo = _motivo_sin_reintento(ritmo, intentos, codigo)
    if motivo is not None and ritmo.rendido:
        # Rendido: no se le envía nada hasta que venza su Retry-After o, si no lo dio, el tope de un aplazamiento.
        return Decision(None, motivo, TOPE_RETRY_AFTER_S if retry_after_s is None else retry_after_s)
    espera = max(retry_after_s, ritmo.pausa) if retry_after_s is not None else 2 * ritmo.pausa
    if motivo is None and ritmo.espera_acumulada_s + espera > TOPE_DE_ESPERA_S:
        motivo = "tope-de-espera"
    if motivo is None and restante_s is not None and espera >= restante_s:
        motivo = "plazo"
    if motivo is not None:
        return Decision(None, motivo, retry_after_s)  # aunque no se repita, el servidor queda aplazado lo que pidió
    intentos.reintentos += 1
    intentos.prohibido = intentos.prohibido or codigo == PROHIBIDO
    ritmo.reintentos += 1
    ritmo.espera_acumulada_s += espera
    return Decision(espera, "protesta")


def _motivo_sin_reintento(ritmo: RitmoDelServidor, intentos: IntentosDeLaPeticion, codigo: int | None) -> str | None:
    """Por qué una protesta no se repite, si no se repite: primero por el servidor y después por la petición.

    Returns:
        El motivo, o None si la protesta puede repetirse.
    """
    return _motivo_del_servidor(ritmo) or _motivo_de_la_peticion(intentos, codigo)


def _motivo_del_servidor(ritmo: RitmoDelServidor) -> str | None:
    """Rinde al servidor a su segunda protesta en el último escalón y aplica sus topes del ciclo.

    Returns:
        El motivo, o None si el servidor admite otro reintento.
    """
    if ritmo.espera_agotada:
        return "tope-de-espera"
    if ritmo.rendido:
        ritmo.rendir()
        return "rendido"
    if ritmo.reintentos >= MAX_REINTENTOS:
        return "tope-de-reintentos-del-servidor"
    return None


def _motivo_de_la_peticion(intentos: IntentosDeLaPeticion, codigo: int | None) -> str | None:
    """Los límites de la petición: no idempotente, tope de reintentos y 403 repetido.

    Returns:
        El motivo, o None si la petición puede repetirse.
    """
    if not intentos.reintentable:
        return "no-idempotente"
    if intentos.reintentos >= MAX_REINTENTOS:
        return "tope-de-reintentos"
    if codigo == PROHIBIDO and intentos.prohibido:
        return "prohibido-repetido"  # un 403 que se repite suele ser un bloqueo: no se insiste
    return None


@dataclass
class RegistroDelServidor:
    """Lo que un proceso pidió a un servidor: peticiones, códigos, reintentos, esperas y fallas sin reintento."""

    peticiones: int = 0
    codigos: Counter[str] = field(default_factory=Counter)
    reintentos: int = 0
    esperas: int = 0  # veces que hubo que esperar antes de enviar
    segundos_esperados: float = 0.0
    escalon_minimo_s: float | None = None  # la pausa más baja con que se le pidió
    protestas: int = 0
    retry_after_s: list[float] = field(default_factory=list)  # los de sus protestas, hasta MAX_RETRY_AFTER_ANOTADOS
    sin_reintento: Counter[str] = field(default_factory=Counter)  # motivo por el que una falla se propagó

    def anotar_espera(self, segundos: float, pausa: float | None = None) -> None:
        """Suma una espera previa al envío y, si se da, la pausa con que sale la petición."""
        self.segundos_esperados += segundos
        if segundos >= ESPERA_APRECIABLE_S:
            self.esperas += 1
        if pausa is not None and (self.escalon_minimo_s is None or pausa < self.escalon_minimo_s):
            self.escalon_minimo_s = pausa

    def anotar_protesta(self, retry_after_s: float | None) -> None:
        """Cuenta una protesta y guarda su Retry-After, si lo trae y aún caben."""
        self.protestas += 1
        if retry_after_s is not None and len(self.retry_after_s) < MAX_RETRY_AFTER_ANOTADOS:
            self.retry_after_s.append(round(retry_after_s, 3))


class RegistroDelRitmo:
    """El registro de un proceso, por servidor, para el informe del ciclo."""

    def __init__(self) -> None:
        self.servidores: dict[str, RegistroDelServidor] = {}

    def de(self, dominio: str) -> RegistroDelServidor:
        """El registro de un servidor, creado vacío la primera vez.

        Returns:
            Su registro.
        """
        return self.servidores.setdefault(dominio, RegistroDelServidor())

    def como_json(
        self, ritmos: dict[str, RitmoDelServidor], ahora: float | None = None
    ) -> dict[str, dict[str, object]]:
        """El registro con el escalón final de cada servidor, en segundos, y si acabó rendido o aplazado.

        Args:
            ritmos: El ritmo con que acabó cada servidor.
            ahora: La hora monotónica del cierre, para decir si un servidor sigue aplazado; sin ella, no lo está.

        Returns:
            {servidor: {peticiones, codigos, reintentos, esperas, segundos_esperados, escalon_minimo_s,
            escalon_final_s, protestas, retry_after_s, sin_reintento, rendido, aplazado}}.
        """
        salida = {}
        for dominio, registro in sorted(self.servidores.items()):
            ritmo = ritmos.get(dominio, RitmoDelServidor())
            salida[dominio] = {
                "peticiones": registro.peticiones,
                "codigos": dict(sorted(registro.codigos.items())),
                "reintentos": registro.reintentos,
                "esperas": registro.esperas,
                "segundos_esperados": round(registro.segundos_esperados, 3),
                "escalon_minimo_s": ritmo.pausa if registro.escalon_minimo_s is None else registro.escalon_minimo_s,
                "escalon_final_s": ritmo.pausa,
                "protestas": registro.protestas,
                "retry_after_s": list(registro.retry_after_s),
                "sin_reintento": dict(sorted(registro.sin_reintento.items())),
                "rendido": ritmo.rendido,
                "aplazado": ahora is not None and max(ritmo.no_antes_de, ritmo.contenido_pendiente_hasta) > ahora,
            }
        return salida

    def escribir(self, carpeta: Path, ritmos: dict[str, RitmoDelServidor], ahora: float | None = None) -> None:
        """Deja el registro de este proceso en la carpeta de turnos, entero o nada (escribe aparte y sustituye)."""
        destino = carpeta / f"{os.getpid()}{SUFIJO_DEL_REGISTRO}"
        provisional = destino.with_name(f".{destino.name}.provisional")
        provisional.write_text(json.dumps(self.como_json(ritmos, ahora), ensure_ascii=False), encoding="utf-8")
        provisional.replace(destino)


def resumir_registros(carpeta: Path) -> dict[str, dict[str, object]]:
    """Suma los registros de ritmo de todos los procesos del ciclo, por servidor.

    Returns:
        {servidor: {peticiones, codigos, reintentos, esperas, segundos_esperados, escalon_minimo_s, escalon_final_s,
        protestas, retry_after_s, sin_reintento, rendido, aplazado}}: sumas, salvo el escalón mínimo (la pausa más
        baja con que se le pidió en algún proceso), el final (la más alta con que acabó en alguno) y rendido o
        aplazado (si lo estaba en alguno). Los Retry-After listados no pasan de MAX_RETRY_AFTER_ANOTADOS.
    """
    sumas: dict[str, dict[str, object]] = {}
    for ruta in sorted(carpeta.glob(f"*{SUFIJO_DEL_REGISTRO}")):
        for dominio, datos in json.loads(ruta.read_text(encoding="utf-8")).items():
            _sumar(sumas.setdefault(dominio, _suma_vacia()), datos)
    return {dominio: _cerrar_suma(suma) for dominio, suma in sorted(sumas.items())}


def _suma_vacia() -> dict[str, object]:
    return {
        "peticiones": 0,
        "codigos": Counter(),
        "reintentos": 0,
        "esperas": 0,
        "segundos_esperados": 0.0,
        "escalon_minimo_s": None,
        "escalon_final_s": 0.0,  # se queda con la mayor de los procesos, que puede estar por debajo de la de partida
        "protestas": 0,
        "retry_after_s": [],
        "sin_reintento": Counter(),
        "rendido": False,
        "aplazado": False,
    }


def _sumar(suma: dict, datos: dict) -> None:
    for campo in ("peticiones", "reintentos", "esperas", "segundos_esperados", "protestas"):
        suma[campo] += datos.get(campo, 0)
    suma["codigos"].update(datos["codigos"])
    suma["sin_reintento"].update(datos["sin_reintento"])
    suma["escalon_final_s"] = max(suma["escalon_final_s"], datos["escalon_final_s"])
    minimo = datos.get("escalon_minimo_s", datos["escalon_final_s"])
    suma["escalon_minimo_s"] = minimo if suma["escalon_minimo_s"] is None else min(suma["escalon_minimo_s"], minimo)
    suma["retry_after_s"] = [*suma["retry_after_s"], *datos.get("retry_after_s", ())][:MAX_RETRY_AFTER_ANOTADOS]
    suma["rendido"] = suma["rendido"] or bool(datos.get("rendido", False))
    suma["aplazado"] = suma["aplazado"] or bool(datos.get("aplazado", False))


def _cerrar_suma(suma: dict) -> dict[str, object]:
    return {
        **suma,
        "codigos": dict(sorted(suma["codigos"].items())),
        "segundos_esperados": round(suma["segundos_esperados"], 3),
        "sin_reintento": dict(sorted(suma["sin_reintento"].items())),
    }
