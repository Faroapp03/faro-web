"""Entrega una comprobación local solo tras el acuse del rechazo y el fin del supervisor."""

import contextlib
import fcntl
import hashlib
import json
import os
import re
import stat
import tempfile
from collections.abc import Iterator
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from plataforma_datos.orquestacion.almacen_trabajos import MAX_RECIBO_BYTES, RUN, _recibo
from plataforma_datos.orquestacion.causas_del_ciclo import causas_del_paquete
from plataforma_datos.orquestacion.generacion_operativa import REVISION
from plataforma_datos.orquestacion.identidad_diagnostico import identidad_del_informe

MARCA = "diagnostico-autorizado.json"
INICIO = "diagnostico-iniciado"
RECIBO = "recibo-callback.json"
COTA = "diagnostico-cota"
TOTALES = "diagnostico-totales.json"
OMITIDO_SIN_GENERACION = "omitido-sin-generacion-verificable"
MAX_MARCA = 1024
MAX_ETAPAS = 999
CATEGORIAS = ("correctas", "reutilizadas", "fallidas", "bloqueadas", "detenidas")
CONTADORES = {"diagnosticos", "omitidos", "terminados", "integridad", *CATEGORIAS}
MADRID = ZoneInfo("Europe/Madrid")


def _leer(ruta: Path, limite: int) -> bytes:
    descriptor = os.open(ruta, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(descriptor, "rb") as archivo:
        ficha = os.fstat(archivo.fileno())
        if not stat.S_ISREG(ficha.st_mode) or ficha.st_nlink != 1 or not 0 < ficha.st_size <= limite:
            raise ValueError("El control del diagnóstico no es un archivo propio")
        datos = archivo.read(limite + 1)
    if not 0 < len(datos) <= limite:
        raise ValueError("El control del diagnóstico está fuera de su límite")
    return datos


def _carpeta(ruta: Path) -> bool:
    return stat.S_ISDIR(ruta.lstat().st_mode)


def acreditacion(  # noqa: PLR0911 - La omisión se decide en cada comprobación cerrada.
    trabajo: Path, recibo: bytes, generacion: dict | None
) -> dict | None:
    """Liga un rechazo confirmado a los bytes locales que llegaron a verificarse.

    Returns:
        La fecha civil del candidato y la huella exacta del recibo, o None cuando falta evidencia suficiente.
    """
    try:
        if generacion is None and _leer(trabajo / COTA, 64) != hashlib.sha256(recibo).hexdigest().encode():
            return None
        candidato = trabajo / "candidato"
        if not (_carpeta(trabajo) and _carpeta(candidato) and _leer(trabajo / RECIBO, MAX_RECIBO_BYTES) == recibo):
            return None
        contenido = json.loads(recibo)
        if contenido["resultado"] != "rechazado" or contenido["error"] != "actualizacion_no_admitida":
            return None
        causas = causas_del_paquete(candidato)
        if causas and any(alarma["tipo"] != "otra" for alarma in causas["alarmas"]):
            return None
        observado = datetime.fromisoformat(contenido["estado"]["observadoEn"])
        if observado.tzinfo is None:
            return None
        return {
            "sha256Recibo": hashlib.sha256(recibo).hexdigest(),
            "dia": observado.astimezone(MADRID).date().isoformat(),
            "generacion": generacion,
        }
    except (OSError, ValueError, TypeError, KeyError):
        return None


def acompanar(resumen: dict, trabajo: Path, recibo: bytes, generacion: dict | None) -> dict:
    """Incluye la acreditación local únicamente después de un rechazo confirmado.

    Returns:
        Resumen cerrado con la acreditación si las entradas pueden verificarse.
    """
    if resumen["resultado"] != "rechazado" or resumen.get("estado") not in {"aplicado", "repetido"}:
        return resumen
    if generacion is None and _rechazo_no_verificable(resumen, recibo):
        return {**resumen, "_diagnostico": OMITIDO_SIN_GENERACION}
    prueba = acreditacion(trabajo, recibo, generacion)
    return {**resumen, "_diagnostico": prueba} if prueba is not None else resumen


def _rechazo_no_verificable(resumen: dict, recibo: bytes) -> bool:
    # El recibo y la causa ya están en el índice del trabajo y en el diario del supervisor. No se lee el candidato.
    try:
        documento = _recibo(recibo)
    except ValueError:
        return False
    return (
        documento["resultado"] == "rechazado"
        and documento["error"] == "candidato_no_verificable"
        and all(documento[k] == resumen.get(k) for k in ("solicitudId", "revisionReserva"))
    )


def _escribir(ruta: Path, datos: bytes) -> None:
    fd = os.open(ruta, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    with os.fdopen(fd, "wb") as archivo:
        archivo.write(datos)


def anotar_cota(trabajo: Path, recibo: bytes) -> None:
    """Recuerda exclusivamente una cota local del exportador, nunca un efecto del almacén."""
    with contextlib.suppress(OSError):
        _escribir(trabajo / COTA, hashlib.sha256(recibo).hexdigest().encode())


def _totales(informe: dict) -> dict[str, int]:
    contadores = dict.fromkeys(CATEGORIAS, 0)
    tipos = {
        "correcta": "correctas",
        "reutilizada": "reutilizadas",
        "fallida": "fallidas",
        "bloqueada": "bloqueadas",
        "detenida": "detenidas",
    }
    etapas = informe.get("etapas", [])
    if isinstance(etapas, dict):
        etapas = list(etapas.values())
    if isinstance(etapas, list):
        for etapa in etapas:
            estado = etapa.get("estado") if isinstance(etapa, dict) else None
            if isinstance(estado, str) and estado in tipos:
                contadores[tipos[estado]] += 1
    return {
        "diagnosticos": 1,
        "omitidos": 0,
        "terminados": int(informe.get("terminado") is True),
        "integridad": int(informe.get("estado") == "integridad"),
        **contadores,
    }


def _totales_guardados(trabajo: Path) -> dict[str, int] | None:
    try:
        ficha = json.loads(_leer(trabajo / TOTALES, 512))
        if (
            isinstance(ficha, dict)
            and set(ficha) == CONTADORES
            and all(type(n) is int and 0 <= n <= MAX_ETAPAS for n in ficha.values())
            and ficha["diagnosticos"] == 1
            and ficha["terminados"] == 1
        ):
            return ficha
    except (OSError, ValueError):
        return None
    return None


def guardar_marca(trabajos: Path, resumen: dict, revision: str) -> bool:
    """Deja la habilitación local sin cambiar el rechazo ya confirmado.

    Returns:
        Si el supervisor pudo crear la prueba local de este rechazo.
    """
    prueba = resumen.get("_diagnostico")
    if (
        not isinstance(prueba, dict)
        or resumen.get("resultado") != "rechazado"
        or resumen.get("estado") not in {"aplicado", "repetido"}
    ):
        return False
    run = resumen["runId"]
    trabajo = trabajos / f"run-{run}-1"
    ficha = json.dumps({**prueba, "run": run, "revision": revision}, separators=(",", ":"), sort_keys=True).encode()
    try:
        if _carpeta(trabajos) and _carpeta(trabajo):
            try:
                _escribir(trabajo / MARCA, ficha)
            except FileExistsError:
                return _leer(trabajo / MARCA, MAX_MARCA) == ficha
            return True
    except (OSError, ValueError):
        return False
    return False


def rechazo_acreditado(trabajo: Path, revision: str, run: str) -> tuple[str, dict]:
    """Comprueba la marca local y su recibo de rechazo exacto.

    Returns:
        Fecha civil e identidad portable del rechazo.

    Raises:
        ValueError: Si la prueba local ha cambiado o pertenece a otro candidato.
    """
    ficha = json.loads(_leer(trabajo / MARCA, MAX_MARCA))
    if not isinstance(ficha, dict) or set(ficha) != {"sha256Recibo", "dia", "run", "revision", "generacion"}:
        raise ValueError("La prueba del rechazo no tiene la forma prevista")
    dia = ficha["dia"]
    if (
        ficha["run"] != run
        or ficha["revision"] != revision
        or not isinstance(dia, str)
        or re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", dia) is None
    ):
        raise ValueError("La prueba del rechazo no corresponde a esta ejecución")
    recibo = _leer(trabajo / RECIBO, MAX_RECIBO_BYTES)
    identidad = identidad_del_informe(run, recibo, ficha["generacion"])
    if identidad["sha256Recibo"] != ficha["sha256Recibo"]:
        raise ValueError("Cambió el recibo local del rechazo")
    generacion = identidad["generacion"]
    if generacion is None:
        if _leer(trabajo / COTA, 64) != identidad["sha256Recibo"].encode():
            raise ValueError("Cambió la marca de cota del rechazo")
    elif generacion["revisionCodigo"] != revision:
        raise ValueError("Cambió la revisión de la generación del rechazo")
    return dia, identidad


@contextlib.contextmanager
def _exclusion(trabajo: Path) -> Iterator[None]:
    ruta = trabajo / INICIO
    with contextlib.suppress(FileExistsError):
        _escribir(ruta, b"1\n")
    descriptor = os.open(ruta, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(descriptor, "rb") as marca:
        ficha = os.fstat(marca.fileno())
        if not stat.S_ISREG(ficha.st_mode) or ficha.st_nlink != 1 or marca.read(3) != b"1\n":
            raise ValueError("Cambió la marca local del diagnóstico")
        fcntl.flock(marca, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def _ejecutar_local(trabajo: Path, revision: str, dia: str, rechazo: dict) -> dict[str, int]:
    from plataforma_datos.orquestacion.diagnostico_candidato import diagnosticar
    from plataforma_datos.orquestacion.sustitucion import escribir_atomico

    with (
        tempfile.TemporaryFile(mode="w+", encoding="utf-8") as privado,
        contextlib.redirect_stdout(privado),
        contextlib.redirect_stderr(privado),
    ):
        informe = diagnosticar(trabajo / "candidato", trabajo / "diagnostico", revision, dia=dia, rechazo=rechazo)
    totales = _totales(informe)
    if totales["terminados"]:
        with contextlib.suppress(OSError):
            escribir_atomico(trabajo / TOTALES, json.dumps(totales, separators=(",", ":")))
    return totales


def ejecutar(trabajos: Path, revision: str, run: str) -> dict[str, int]:
    """Usa el candidato local y permite continuar sus etapas con exclusión.

    Returns:
        Contadores cerrados del diagnóstico, o un total de cero cuando se omite.

    Raises:
        ValueError: Si los identificadores de ejecución no son canónicos.
    """
    omitido = {**dict.fromkeys(CONTADORES, 0), "omitidos": 1}
    if not RUN.fullmatch(run) or not REVISION.fullmatch(revision):
        raise ValueError("Identidad de diagnóstico no válida")
    trabajo = trabajos / f"run-{run}-1"
    try:
        if not all(_carpeta(ruta) for ruta in (trabajos, trabajo, trabajo / "candidato")):
            return omitido
        dia, identidad = rechazo_acreditado(trabajo, revision, run)
    except (OSError, ValueError):
        return omitido
    with _exclusion(trabajo):
        return _totales_guardados(trabajo) or _ejecutar_local(trabajo, revision, dia, identidad)
