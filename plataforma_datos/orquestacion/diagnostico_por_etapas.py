"""Diagnóstico privado de etapas sobre una copia estable del candidato."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from plataforma_datos.comun.nucleo import ErrorFuente
from plataforma_datos.orquestacion.sustitucion import escribir_atomico


class FalloDeEtapa(ValueError):
    """Fallo de datos o de capacidad que permite comprobar otras ramas."""


class IntegridadDelDiagnostico(ValueError):
    """Los bytes del punto de control o del candidato no son fiables."""


@dataclass(frozen=True)
class Etapa:
    """Control sin efectos externos y entradas que determinan íntegramente su resultado."""

    nombre: str
    depende: tuple[str, ...]
    entradas: Callable[[], dict[str, str]]
    comprobar: Callable[[], None]


def huella(objeto: object) -> str:
    """Calcula la identidad del documento.

    Returns:
        SHA-256 de su representación canónica.
    """
    return hashlib.sha256(json.dumps(objeto, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def _evidencia(nombre: str, entradas: dict[str, str], dependencias: dict[str, str]) -> dict:
    return {"version": 1, "etapa": nombre, "entradas": entradas, "dependencias": dependencias}


def _escribir_punto(ruta: Path, evidencia: dict, fallo: str | None) -> None:
    contenido = {"evidencia": evidencia, "fallo": fallo}
    escribir_atomico(ruta, json.dumps({"contenido": contenido, "sha256": huella(contenido)}, sort_keys=True))


def _leer_punto(ruta: Path, evidencia: dict[str, Any]) -> str | None:
    if ruta.is_symlink():
        raise IntegridadDelDiagnostico("Punto de control enlazado")
    documento = json.loads(ruta.read_bytes())
    contenido = documento["contenido"]
    if (
        contenido["evidencia"] != evidencia
        or documento["sha256"] != huella(contenido)
        or (contenido["fallo"] is not None and type(contenido["fallo"]) is not str)
    ):
        raise IntegridadDelDiagnostico("Punto de control alterado")
    return contenido["fallo"]


def _comprobar(etapa: Etapa, fila: dict[str, Any], anteriores: dict[str, dict[str, Any]], destino: Path) -> None:
    entradas = etapa.entradas()
    dependencias = {nombre: anteriores[nombre]["clave"] for nombre in etapa.depende}
    evidencia = _evidencia(etapa.nombre, entradas, dependencias)
    clave = huella(evidencia)
    fila.update(entradas=entradas, clave=clave)
    ruta = destino / f"etapa-{clave}.json"
    if ruta.is_file() or ruta.is_symlink():
        fallo = _leer_punto(ruta, evidencia)
        fila["reutilizada"] = True
        if fallo is not None:
            raise FalloDeEtapa(fallo)
        fila["estado"] = "reutilizada"
        return
    fallo = None
    try:
        etapa.comprobar()
    except FalloDeEtapa as error:
        fallo = str(error)
    _escribir_punto(ruta, evidencia, fallo)
    if fallo is not None:
        raise FalloDeEtapa(fallo)
    fila["estado"] = "correcta"


def _punto_portable(etapa: Etapa, fila: dict, anteriores: dict) -> tuple[str, dict, str | None] | None:
    if type(fila) is not dict or fila.get("depende") != list(etapa.depende):
        raise IntegridadDelDiagnostico("Dependencias del informe incoherentes")
    estado = fila.get("estado")
    if estado in ("bloqueada", "detenida") or (estado == "fallida" and "clave" not in fila):
        return None
    entradas = fila.get("entradas")
    if estado not in ("correcta", "reutilizada", "fallida") or type(entradas) is not dict:
        raise IntegridadDelDiagnostico("Resultado del informe incoherente")
    if not all(type(k) is str and type(v) is str for k, v in entradas.items()):
        raise IntegridadDelDiagnostico("Entradas del informe incoherentes")
    fallo = fila.get("causa") if estado == "fallida" else None
    if estado == "fallida" and (type(fallo) is not str or not fallo):
        raise IntegridadDelDiagnostico("Fallo del informe sin causa")
    evidencia = _evidencia(etapa.nombre, entradas, {nombre: anteriores[nombre] for nombre in etapa.depende})
    clave = huella(evidencia)
    if fila.get("clave") != clave:
        raise IntegridadDelDiagnostico("Punto del informe sin identidad equivalente")
    return clave, evidencia, fallo


def restaurar_puntos(informe: dict, etapas: list[Etapa], destino: Path) -> None:
    """Restaura resultados portables acreditados por el informe bajo exclusión del destino.

    Raises:
        IntegridadDelDiagnostico: Si el informe no coincide con el prefijo del registro o algún punto difiere.
    """
    filas = informe["etapas"]
    seleccion = etapas if informe["terminado"] else etapas[: len(filas)]
    if set(filas) != {etapa.nombre for etapa in seleccion}:
        raise IntegridadDelDiagnostico("Etapas del informe fuera del registro")
    puntos, correctas = [], {}
    for etapa in seleccion:
        punto = _punto_portable(etapa, filas[etapa.nombre], correctas)
        if punto is not None:
            clave, evidencia, fallo = punto
            ruta = destino / f"etapa-{clave}.json"
            if ruta.is_file() or ruta.is_symlink():
                if _leer_punto(ruta, evidencia) != fallo:
                    raise IntegridadDelDiagnostico("Punto local distinto del informe")
            else:
                puntos.append((ruta, evidencia, fallo))
            if fallo is None:
                correctas[etapa.nombre] = clave
    for ruta, evidencia, fallo in puntos:
        _escribir_punto(ruta, evidencia, fallo)


def ejecutar(etapas: Iterable[Etapa], destino: Path, contexto: dict[str, Any]) -> dict[str, Any]:
    """Anota fallos independientes, bloqueos y un único informe privado.

    Returns:
        El informe de diagnóstico, que nunca autoriza la publicación.

    Raises:
        ValueError: Si el registro tiene una dependencia desconocida o un nombre repetido.
    """
    filas: dict[str, dict[str, Any]] = {}
    informe = {"version": 1, **contexto, "estado": "correcto", "terminado": False, "etapas": filas}
    for etapa in etapas:
        if etapa.nombre in filas or not set(etapa.depende) <= filas.keys():
            raise ValueError("Registro de etapas incoherente")
        fila: dict[str, Any] = {"depende": list(etapa.depende)}
        filas[etapa.nombre] = fila
        bloqueos = [d for d in etapa.depende if filas[d]["estado"] not in ("correcta", "reutilizada")]
        if informe["estado"] == "integridad":
            fila.update(estado="detenida", causa="integridad")
        elif bloqueos:
            fila.update(estado="bloqueada", por=bloqueos)
        else:
            try:
                _comprobar(etapa, fila, filas, destino)
            except FalloDeEtapa as error:
                fila.update(estado="fallida", causa=str(error))
                informe["estado"] = "con-errores"
            except (ErrorFuente, OSError, ValueError, KeyError, TypeError) as error:
                fila.update(estado="detenida", causa=type(error).__name__)
                informe["estado"] = "integridad"
        escribir_atomico(destino / "informe.json", json.dumps(informe, sort_keys=True))
    informe["terminado"] = True
    escribir_atomico(destino / "informe.json", json.dumps(informe, sort_keys=True))
    return informe
