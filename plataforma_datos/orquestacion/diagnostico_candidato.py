"""Ensayo local de un candidato estable. Solo escribe sus puntos de control y su informe privado."""

from __future__ import annotations

import argparse
import contextlib
import fcntl
import hashlib
import os
import re
import stat
import subprocess
import sys
from collections.abc import Iterator
from datetime import date
from pathlib import Path
from typing import Any

from plataforma_datos.comun.nucleo import HuellaIncorrecta, ValidacionFallida
from plataforma_datos.orquestacion import admision
from plataforma_datos.orquestacion import generacion_operativa as gen
from plataforma_datos.orquestacion.archivos_de_generacion import _camino, _propio
from plataforma_datos.orquestacion.continuacion_del_diagnostico import (
    InformeArchivado,
    SinCopiaIntegra,
    preparar_continuacion,
)
from plataforma_datos.orquestacion.diagnostico_de_codigo import reserva_calendario
from plataforma_datos.orquestacion.diagnostico_por_etapas import (
    Etapa,
    FalloDeEtapa,
    IntegridadDelDiagnostico,
    ejecutar,
    huella,
    restaurar_puntos,
)
from plataforma_datos.orquestacion.identidad_diagnostico import VERSION_PORTABLE, comprobar_identidad
from plataforma_datos.orquestacion.modulos import MODULOS, Modulo, carpetas


def _sha(ruta: Path) -> str:
    with ruta.open("rb") as entrada:
        return hashlib.file_digest(entrada, "sha256").hexdigest()


def _firmas_reglas() -> tuple[str, str]:
    raiz = Path(__file__).resolve().parents[1]
    comunes = {p for p in (raiz / "comun").rglob("*.py") if "pruebas" not in p.relative_to(raiz).parts}
    comunes.update(
        raiz / "orquestacion" / n
        for n in ("admision.py", "diagnostico_candidato.py", "diagnostico_por_etapas.py", "archivos_de_generacion.py")
    )
    empresas = raiz / "mercado/fuentes/empresas"
    especificas = {
        *empresas.glob("piezas/*.py"),
        *empresas.glob("piezas/*.json"),
        *empresas.glob("contratos/*.json"),
        raiz / "orquestacion/cobertura_originales.py",
    }

    def firmar(archivos: set[Path]) -> str:
        return huella({p.relative_to(raiz).as_posix(): _sha(p) for p in sorted(archivos)})

    return firmar(comunes), firmar(especificas)


def _entrada(raiz: Path, relativa: str) -> str:
    try:
        ruta = _camino(raiz, relativa)
        _propio(ruta)
    except FileNotFoundError:
        return "ausente"
    return _sha(ruta)


def _etapa_modulo(raiz: Path, modulo: Modulo, firma: str) -> Etapa:
    carpeta = carpetas(modulo)[2]
    control = f"{carpeta}/validacion.json"

    def entradas() -> dict[str, str]:
        resultado = {"reglas": firma, control: _entrada(raiz, control)}
        if resultado[control] == "ausente":
            resultado["sinVersion"] = str(gen._sin_version_catalogo(raiz, modulo.id))
        if modulo.id == "empresas":
            resultado["conjunto"] = _entrada(raiz, f"{carpeta}/empresas.json")
        return resultado

    def comprobar() -> None:
        if not (raiz / control).is_file():
            if gen._sin_version_catalogo(raiz, modulo.id):
                return
            raise FalloDeEtapa("falta-informe-de-validacion")
        try:
            admision.exigir_admitido(modulo.id, ruta=raiz / control)
        except ValidacionFallida as error:
            raise FalloDeEtapa(str(error)) from error

    return Etapa(modulo.id, modulo.entradas, entradas, comprobar)


def _etapas(raiz: Path, revision: str, dia: str, destino: Path) -> Iterator[Etapa]:
    def comprobar_paquete() -> dict[str, str]:
        gen._datos(raiz)
        return {"manifiesto": _entrada(raiz, "datos/manifiesto.json")}

    yield Etapa("integridad-paquete", (), comprobar_paquete, lambda: None)
    yield reserva_calendario(dia, destino)
    comunes, empresas = _firmas_reglas()
    for modulo in MODULOS:
        firma = huella([comunes, empresas]) if modulo.id == "empresas" else comunes
        yield _etapa_modulo(raiz, modulo, firma)

    dimensiones: dict[str, int] = {}

    def entradas_manifiesto() -> dict[str, str]:
        try:
            seleccion = gen._seleccion(raiz)
            _, serializado = gen.serializar_inventario(raiz, revision, seleccion)
            contenido = serializado.encode()
        except gen.CotaDeExportacion as error:
            raise FalloDeEtapa("cota-del-inventario-superada") from error
        except (HuellaIncorrecta, gen.GeneracionInvalida) as error:
            raise IntegridadDelDiagnostico("inventario-no-verificable") from error
        except FileNotFoundError as error:
            raise FalloDeEtapa("falta-una-entrada-del-inventario") from error
        dimensiones["bytes"] = len(contenido)
        return {
            "sha256": hashlib.sha256(contenido).hexdigest(),
            "bytes": str(len(contenido)),
            "limite": str(gen.MAX_MANIFIESTO_BYTES),
        }

    def medir() -> None:
        if dimensiones["bytes"] > gen.MAX_MANIFIESTO_BYTES:
            raise FalloDeEtapa(f"manifiesto-de-{dimensiones['bytes']}-bytes-supera-{gen.MAX_MANIFIESTO_BYTES}")

    yield Etapa("manifiesto-generacion", tuple(m.id for m in MODULOS), entradas_manifiesto, medir)


def _seleccionar(etapas: Iterator[Etapa], unica: str | None) -> list[Etapa]:
    lista = list(etapas)
    if unica is None:
        return lista
    if unica not in {etapa.nombre for etapa in lista}:
        raise ValueError("Etapa desconocida")
    requeridas = {"integridad-paquete", unica}
    for etapa in reversed(lista):
        if etapa.nombre in requeridas:
            requeridas.update(etapa.depende)
    return [etapa for etapa in lista if etapa.nombre in requeridas]


@contextlib.contextmanager
def _exclusion(destino: Path) -> Iterator[None]:
    ruta = destino / "diagnostico.lock"
    descriptor = os.open(ruta, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, 0o600)
    with os.fdopen(descriptor, "r+b") as lock:
        fichero = os.fstat(lock.fileno())
        if not stat.S_ISREG(fichero.st_mode) or fichero.st_nlink != 1 or fichero.st_size:
            raise ValueError("El cerrojo del diagnóstico no es verificable")
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def diagnosticar(  # noqa: PLR0913 - Conserva la entrada local y permite añadir la prueba del rechazo o su informe previo.
    candidato: Path,
    destino_privado: Path,
    revision_codigo: str,
    *,
    dia: str,
    etapa: str | None = None,
    rechazo: dict | None = None,
    desde: InformeArchivado | None = None,
) -> dict[str, Any]:
    """Comprueba los controles locales del candidato y la capacidad del inventario de generación.

    Returns:
        Informe privado con los estados de cada etapa y las identidades de sus entradas.

    Raises:
        ValueError: Si no se acredita un directorio de trabajo separado o una identidad válida.
    """
    if not re.fullmatch(r"[a-f0-9]{40}", revision_codigo) or date.fromisoformat(dia).isoformat() != dia:
        raise ValueError("Identidad del diagnóstico inválida")
    if desde is not None and (etapa is not None or rechazo is not None):
        raise ValueError("La continuación requiere el informe completo del rechazo")
    raiz, previo = (
        preparar_continuacion(desde, candidato, revision_codigo, dia)
        if desde is not None
        else (candidato.resolve(strict=True), None)
    )
    destino = destino_privado.resolve()
    if destino_privado.is_symlink() or destino.is_relative_to(raiz) or raiz.is_relative_to(destino):
        raise ValueError("El informe requiere su propia carpeta")
    destino.mkdir(mode=0o700, parents=True, exist_ok=True)
    if destino.stat().st_uid != os.getuid() or destino.stat().st_mode & 0o077:
        raise ValueError("El diagnóstico requiere un directorio privado")
    contexto: dict[str, Any] = {"revisionCodigo": revision_codigo, "dia": dia, "seleccion": etapa or "todas"}
    with _exclusion(destino):
        etapas = _seleccionar(_etapas(raiz, revision_codigo, dia, destino), etapa)
        if previo is not None:
            rechazo = previo["rechazo"]
            restaurar_puntos(previo, etapas, destino)
        if rechazo is not None:
            comprobar_identidad(rechazo)
            contexto.update(version=VERSION_PORTABLE, rechazo=rechazo)
        return ejecutar(etapas, destino, contexto)


def main() -> int:
    """Ejecuta un ensayo reproducible sin credenciales ni efectos de publicación.

    Returns:
        Cero si pasan los controles, uno si hay fallos, dos si no se acredita la integridad.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidato", required=True, type=Path)
    parser.add_argument("--destino", required=True, type=Path)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--dia", required=True)
    parser.add_argument("--etapa", help="Reproduce esta etapa con sus dependencias")
    parser.add_argument("--desde-informe", type=Path, help="Retoma las conclusiones de un informe privado acreditado")
    parser.add_argument("--sha256-informe", help="Huella exacta del informe archivado")
    parser.add_argument("--recibo", type=Path, help="Recibo exacto del rechazo archivado")
    args = parser.parse_args()
    archivos = (args.desde_informe, args.sha256_informe, args.recibo)
    if any(archivos) and (not all(archivos) or args.etapa is not None):
        parser.error("Para continuar se requieren informe, SHA y recibo, y se comprueba todo el registro")
    desde = InformeArchivado(*archivos) if args.desde_informe else None
    try:
        informe = diagnosticar(args.candidato, args.destino, args.revision, dia=args.dia, etapa=args.etapa, desde=desde)
    except SinCopiaIntegra:
        print("Diagnóstico privado: sin-copia-integra")
        return 2
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        print("Diagnóstico privado: no-verificado")
        return 2
    print("Diagnóstico privado:", informe["estado"])
    return {"correcto": 0, "con-errores": 1, "integridad": 2}[informe["estado"]]


if __name__ == "__main__":
    sys.exit(main())
