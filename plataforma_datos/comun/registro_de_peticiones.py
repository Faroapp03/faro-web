"""Registro detallado de cada petición HTTP del ciclo: una línea JSON por intento, para el informe privado.

Cada proceso que consulta fuentes con una carpeta de turnos deja en ella `<pid>.peticiones.jsonl`, escrito en anexo
bajo el mismo cerrojo que su turno: una línea por cada envío (el primero, cada reintento y cada salto de una
redirección) y otra por cada petición que no llegó a salir (plazo agotado o servidor aplazado). Al cerrar las
descargas, `reunir` junta los de todos los procesos en un solo archivo, ordenado por instante.

De cada intento se guarda: el instante UTC, el servidor, el método, el camino de la dirección, el código HTTP o la
clase del error, los bytes leídos, la duración, el número de intento y de salto, el Retry-After recibido y lo que
decidió el ritmo (si se repite, cuánto espera, la pausa antes y después, si el servidor quedó rendido o aplazado), y
la fuente y el paso del proceso. De la dirección nunca se guardan las credenciales, el fragmento ni los valores de
la consulta: de la consulta, solo los nombres de sus parámetros. No se guardan cabeceras ni cuerpos. Los clientes
propios (almacén, mantenimiento, dependencias) no pasan por aquí.

El registro tiene tope: cada proceso deja de escribir al llegar a MAX_LINEAS o MAX_BYTES y lo dice en su última
línea; el archivo reunido respeta el mismo tope y avisa si se cortó. Va solo al informe privado del ciclo.
"""

import json
import os
import re
import sys
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

SUFIJO = ".peticiones.jsonl"
MAX_LINEAS = 50_000
MAX_BYTES = 20 * 1024 * 1024
MAX_RUTA = 300
MAX_PARAMETROS = 20
_SERVIDOR = re.compile(r"[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?")
_PARAMETRO = re.compile(r"[A-Za-z0-9_.\[\]-]{1,40}")
_MODULO = re.compile(r"plataforma_datos(\.[a-z0-9_]+){1,8}")
_PASO = re.compile(r"[a-z][a-z0-9_-]{0,39}")
_INSTANTE = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z")


def direccion_publica(url: str) -> tuple[str, list[str]]:
    """Lo que se guarda de una dirección: su camino y los nombres de los parámetros de su consulta.

    Returns:
        El camino, acotado, y los nombres de parámetro distintos, ordenados; nunca valores, credenciales ni fragmento.
    """
    partes = urlsplit(url)
    nombres = {nombre if _PARAMETRO.fullmatch(nombre) else "?" for nombre, _ in parse_qsl(partes.query, True)}
    return (partes.path or "/")[:MAX_RUTA], sorted(nombres)[:MAX_PARAMETROS]


def origen_del_proceso() -> tuple[str, str]:
    """La fuente y el paso de este proceso: el módulo con que se lanzó (`python -m …`) y su primera orden.

    Returns:
        El módulo sin el prefijo del paquete y la orden; cadenas vacías si no tienen la forma de un identificador.
    """
    especificacion = getattr(sys.modules.get("__main__"), "__spec__", None)
    modulo = getattr(especificacion, "name", None) or ""
    fuente = modulo.removeprefix("plataforma_datos.") if _MODULO.fullmatch(modulo) else ""
    orden = sys.argv[1] if len(sys.argv) > 1 else ""
    return fuente, orden if _PASO.fullmatch(orden) else ""


@dataclass
class Intento:
    """Un envío a un servidor, o una petición que no llegó a salir, con lo que el ritmo decidió después."""

    instante_utc: str
    servidor: str
    metodo: str | None
    ruta: str
    parametros: list[str]
    intento: int
    salto: int
    enviada: bool
    espera_previa_s: float
    escalon_antes_s: float
    codigo: int | None = None
    error: str | None = None
    bytes: int | None = None
    duracion_s: float | None = None
    retry_after_s: float | None = None
    decision: str | None = None
    espera_s: float | None = None
    escalon_despues_s: float | None = None
    rendido: bool = False
    aplazado: bool = False
    fuente: str = ""
    paso: str = ""
    inicio: float = field(default=0.0, repr=False)

    def linea(self) -> str:
        """El intento como una línea JSON.

        Returns:
            La línea, sin salto final.
        """
        datos = asdict(self)
        del datos["inicio"]
        return json.dumps(datos, ensure_ascii=False, separators=(",", ":"))


CAMPOS = frozenset(Intento.__dataclass_fields__) - {"inicio"}


def _ahora_utc() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class RegistroDePeticiones:
    """El registro de un proceso: escribe cada intento al cerrarse, en anexo, hasta su tope."""

    def __init__(self, carpeta: Path | None, instante: Callable[[], str] = _ahora_utc) -> None:
        self._carpeta = carpeta
        self._instante = instante
        self._fuente, self._paso = origen_del_proceso()
        self._lineas, self._bytes, self._cortado = 0, 0, False
        self.actual: Intento | None = None

    def empezar(self, url: str, servidor: str, datos: dict[str, object], ahora: float) -> None:
        """Abre el intento que va a enviarse, o que no llegará a salir; el anterior, si sigue abierto, se cierra."""
        if self._carpeta is None:
            return
        ruta, parametros = direccion_publica(url)
        self.actual = Intento(
            instante_utc=self._instante(),
            servidor=servidor,
            ruta=ruta,
            parametros=parametros,
            fuente=self._fuente,
            paso=self._paso,
            inicio=ahora,
            **datos,
        )

    def anotar(self, **campos: object) -> None:
        """Completa el intento abierto con lo que se va sabiendo de él (código, bytes, decisión del ritmo)."""
        if self.actual is not None:
            for nombre, valor in campos.items():
                setattr(self.actual, nombre, valor)

    def cerrar(self, ahora: float, **campos: object) -> None:
        """Escribe el intento abierto con su duración y lo que el ritmo dejó decidido."""
        if self.actual is None:
            return
        self.anotar(**campos)
        self.actual.duracion_s = round(max(ahora - self.actual.inicio, 0.0), 3)
        linea, self.actual = self.actual.linea(), None
        self._escribir(linea)

    def _escribir(self, linea: str) -> None:
        if self._carpeta is None or self._cortado:
            return
        if self._lineas >= MAX_LINEAS or self._bytes + len(linea.encode()) + 1 > MAX_BYTES:
            self._cortado = True
            linea = json.dumps({"cortado": True, "lineas": self._lineas, "instante_utc": self._instante()})
        try:
            with (self._carpeta / f"{os.getpid()}{SUFIJO}").open("a", encoding="utf-8") as archivo:
                archivo.write(linea + "\n")
        except OSError:
            # El registro acompaña a la descarga; si no puede escribirse, la descarga sigue y deja de anotarse.
            self._cortado = True
            return
        self._lineas += 1
        self._bytes += len(linea.encode()) + 1


def linea_valida(dato: object) -> bool:
    """Si una línea leída de la carpeta de turnos tiene la forma de un intento; nada más entra en el informe.

    Returns:
        True solo para un objeto con campos conocidos, un servidor con forma de nombre de host y su instante.
    """
    return (
        isinstance(dato, dict)
        and set(dato) <= CAMPOS
        and isinstance(dato.get("servidor"), str)
        and _SERVIDOR.fullmatch(dato["servidor"]) is not None
        and isinstance(dato.get("instante_utc"), str)
        and _INSTANTE.fullmatch(dato["instante_utc"]) is not None
        and isinstance(dato.get("ruta"), str)
        and len(dato["ruta"]) <= MAX_RUTA
    )


def reunir(carpeta: Path, destino: Path, *, max_lineas: int = MAX_LINEAS, max_bytes: int = MAX_BYTES) -> dict:
    """Junta los registros de todos los procesos del ciclo en un solo JSONL, ordenado por instante y con tope.

    Args:
        carpeta: La carpeta de turnos del ciclo, con un `<pid>.peticiones.jsonl` por proceso.
        destino: El archivo reunido; se escribe aparte y se sustituye, entero o nada.
        max_lineas: Tope de líneas del archivo reunido.
        max_bytes: Tope de bytes del archivo reunido.

    Returns:
        «lineas» y «bytes» escritos, «cortado» (si algún proceso o el reunido llegaron al tope) y «descartadas» (las
        líneas que no tenían la forma de un intento).
    """
    intentos, descartadas, cortado = [], 0, False
    for ruta in sorted(carpeta.glob(f"*{SUFIJO}")):
        with ruta.open(encoding="utf-8", errors="replace") as archivo:
            for texto in archivo:
                try:
                    dato = json.loads(texto)
                except ValueError:
                    descartadas += 1
                    continue
                if isinstance(dato, dict) and dato.get("cortado") is True:
                    cortado = True
                elif linea_valida(dato):
                    intentos.append(dato)
                else:
                    descartadas += 1
    intentos.sort(key=lambda dato: dato["instante_utc"])
    escritas, total = 0, 0
    provisional = destino.with_name(f".{destino.name}.provisional")
    with provisional.open("w", encoding="utf-8") as salida:
        for dato in intentos:
            linea = json.dumps(dato, ensure_ascii=False, separators=(",", ":")) + "\n"
            if escritas >= max_lineas or total + len(linea.encode()) > max_bytes:
                cortado = True
                break
            salida.write(linea)
            escritas, total = escritas + 1, total + len(linea.encode())
    provisional.replace(destino)
    return {"lineas": escritas, "bytes": total, "cortado": cortado, "descartadas": descartadas}
