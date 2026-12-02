"""Registra en el runner oficial los campos privados de los JSON que ya recibe el paso."""

from __future__ import annotations

import json
import os
import re
import sys
from collections.abc import Iterator
from urllib.parse import urlsplit

ALMACEN = "FARO_ALMACEN_S3"
FIRMA = "FARO_FIRMA_DIARIA"
PERFILES = ("FARO_CLOUDFLARE_CONFIGURACION_JSON", "FARO_CLOUDFLARE_CURSOS_CONFIGURACION_JSON")
# Estos campos de los perfiles describen el runtime y el contrato público de la aplicación.
PUBLICOS = {"compatibility_date", "compatibility_flags", "rules", "version_metadata", "triggers", "limits"}


def _sin_duplicados(pares: list[tuple[str, object]]) -> dict[str, object]:
    campos = dict(pares)
    if len(campos) != len(pares):
        raise ValueError
    return campos


def _textos(valor: object) -> Iterator[str]:
    if isinstance(valor, str):
        if valor.strip():
            yield valor
    elif isinstance(valor, (dict, list)):
        for campo in valor.values() if isinstance(valor, dict) else valor:
            yield from _textos(campo)


def _almacen(documento: dict[str, object]) -> Iterator[str]:
    for campo in ("bucket", "prefijo", "endpoint"):
        yield from _textos(documento.get(campo))
    endpoint = documento.get("endpoint")
    if isinstance(endpoint, str) and (host := urlsplit(endpoint).hostname):
        yield host
        # Un SDK puede citar la cuenta o el host sin el esquema. R2 admite también endpoints jurisdiccionales.
        cuenta = re.fullmatch(r"([a-f0-9]{32})(?:\.[a-z0-9-]+)?\.r2\.cloudflarestorage\.com", host)
        if cuenta:
            yield cuenta[1]


# Pares de campo y valor del contrato público. Un texto idéntico bajo un campo privado sigue siendo privado.
BANDERAS = {"FARO_ADMIN_EXIGIR_MFA", "FARO_API_SOCIOS"}
ESTRUCTURA = {
    ("assets", "binding"): {"ASSETS"},
    ("assets", "html_handling"): {"none"},
    ("assets", "not_found_handling"): {"none"},
    ("durable_objects", "bindings", "name"): {"REGISTRO_SOCIOS", "CALCULO_CONSULTAS", "CALCULO_CURSOS"},
    ("durable_objects", "bindings", "class_name"): {"AccesoPublicoDurable", "ConsultasDurable", "CursosDurable"},
    ("migrations", "new_sqlite_classes"): {"AccesoPublicoDurable", "ConsultasDurable", "CursosDurable"},
    ("services", "binding"): {"CURSOS"},
}


def _campos_del_perfil(valor: object, camino: tuple[str, ...]) -> Iterator[str]:
    if isinstance(valor, dict):
        for nombre, contenido in valor.items():
            yield from _campos_del_perfil(contenido, (*camino, nombre))
    elif isinstance(valor, list):
        for contenido in valor:
            yield from _campos_del_perfil(contenido, camino)
    elif isinstance(valor, str) and valor not in ESTRUCTURA.get(camino, ()):
        yield from _textos(valor)


def _variables_del_perfil(valor: object) -> Iterator[str]:
    # Wrangler admite variables cuyo valor es a su vez un JSON serializado, por ejemplo la confianza OIDC.
    if not isinstance(valor, dict):
        yield from _textos(valor)
        return
    for nombre, variable in valor.items():
        if nombre in BANDERAS and variable in ("si", "no"):
            continue
        yield from _textos(variable)
        if isinstance(variable, str) and variable.lstrip().startswith(("{", "[")):
            try:
                interior = json.loads(variable, object_pairs_hook=_sin_duplicados)
            except json.JSONDecodeError:
                continue
            yield from _textos(interior)


def _componentes(nombre: str, documento: dict[str, object]) -> Iterator[str]:
    if nombre == ALMACEN:
        yield from _almacen(documento)
    elif nombre == FIRMA:
        # El certificado, los algoritmos y las claves públicas se distribuyen con la web.
        for clave in documento["claves"]:
            yield from _textos(clave["privada"])
    else:
        for campo, valor in documento.items():
            if campo == "vars":
                yield from _variables_del_perfil(valor)
            elif campo not in PUBLICOS:
                yield from _campos_del_perfil(valor, (campo,))


def _orden(valor: str) -> str:
    if any(ord(c) < ord(" ") and c not in "\r\n\t" for c in valor):
        raise ValueError
    # El orden es el de @actions/core para los datos (no propiedades) de un workflow command.
    escapado = valor.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
    return f"::add-mask::{escapado}\n"


def _preparar() -> bytes:
    valores = set()
    for nombre in (ALMACEN, FIRMA, *PERFILES):
        if texto := os.environ.get(nombre):
            documento = json.loads(texto, object_pairs_hook=_sin_duplicados)
            if not isinstance(documento, dict):
                raise ValueError
            valores.update(_componentes(nombre, documento))
    return "".join(_orden(valor) for valor in sorted(valores)).encode("utf-8")


def main() -> int:
    """Emite las órdenes solo por la salida que interpreta el runner de GitHub.

    Returns:
        Cero al registrar todas las máscaras o uno sin revelar el valor que falló.
    """
    if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted":
        print("El registro de máscaras requiere el runner alojado de GitHub.", file=sys.stderr)
        return 1
    try:
        salida = _preparar()
    except (ValueError, KeyError, TypeError, RecursionError):
        print("No se pudieron preparar las máscaras de un secreto compuesto.", file=sys.stderr)
        return 1
    sys.stdout.buffer.write(salida)
    return 0


if __name__ == "__main__":
    sys.exit(main())
