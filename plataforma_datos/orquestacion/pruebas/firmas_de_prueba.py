"""Firmas de prueba para los artefactos sintéticos de estas pruebas.

El cotejo que admite un artefacto (herramientas/cloudflare/artefacto.ts, que lanza almacen_artefactos) solo acepta
la raíz de las fuentes: no lee una raíz del entorno. Las pruebas no tienen la clave diaria de lo publicado, así que
firman sus artefactos con una cadena de prueba y lanzan ese mismo cotejo con la raíz de la cadena en el lugar de la
de las fuentes (pruebas/ayudas/precarga-de-la-raiz-de-prueba.ts). El código del producto se ejecuta tal cual.
"""

import functools
import json
import os
import shutil
import subprocess
from collections.abc import Mapping, Sequence
from contextlib import AbstractContextManager
from pathlib import Path
from unittest import mock

from plataforma_datos.comun.nucleo import RAIZ
from plataforma_datos.orquestacion import almacen_artefactos
from plataforma_datos.orquestacion.procesos import ejecutar_con_plazo

MANIFIESTO = "web/firmas/manifiesto.json"
FIRMA = "web/firmas/manifiesto.firma.json"
RAIZ_DE_PRUEBA = "FARO_RAIZ_DE_PRUEBA"
CLAVE_DIARIA = "FARO_FIRMA_DIARIA"
ORDEN_DE_LA_CADENA = RAIZ / "herramientas/firmas/raiz-de-prueba.ts"
FIRMADOR = RAIZ / "pruebas/ayudas/firmar-fixture.ts"
PRECARGA = "--import=" + (RAIZ / "pruebas/ayudas/precarga-de-la-raiz-de-prueba.ts").as_uri()
IMPRIMIR = (
    "process.stdout.write(JSON.stringify(Object.fromEntries("
    f"['{RAIZ_DE_PRUEBA}','{CLAVE_DIARIA}'].map((n)=>[n,process.env[n]]))))"
)
PLAZO_S = 120


def _nodo() -> str:
    nodo = shutil.which("node")
    if nodo is None:
        raise RuntimeError("Falta node para firmar los artefactos de prueba")
    return nodo


@functools.cache
def cadena() -> dict[str, str]:
    """Da la cadena de prueba de este proceso: la de la batería, si llega entera, o una nueva.

    La crea la orden del producto (`npm run firmas:prueba`), que solo respeta una cadena de prueba completa.

    Returns:
        Las dos variables de la construcción: la raíz de prueba y su clave diaria.
    """
    nombres = (RAIZ_DE_PRUEBA, CLAVE_DIARIA)
    completa = all(os.environ.get(n, "").strip() for n in nombres)
    entorno = {"PATH": os.environ.get("PATH", os.defpath), **({n: os.environ[n] for n in nombres} if completa else {})}
    nodo = _nodo()
    hecho = subprocess.run(
        [nodo, str(ORDEN_DE_LA_CADENA), "--siempre", nodo, "-e", IMPRIMIR],
        cwd=RAIZ,
        env=entorno,
        capture_output=True,
        text=True,
        timeout=PLAZO_S,
        check=True,
    )
    return json.loads(hecho.stdout)


@functools.cache
def firma(manifiesto: bytes, paquete: str) -> bytes:
    """Firma el manifiesto del dispositivo de un artefacto de prueba con la clave diaria de la cadena.

    Args:
        manifiesto: Los bytes de web/firmas/manifiesto.json.
        paquete: La versión del paquete que nombra.

    Returns:
        Los bytes de web/firmas/manifiesto.firma.json.
    """
    hecho = subprocess.run(
        [_nodo(), str(FIRMADOR), paquete],
        cwd=RAIZ,
        env={"PATH": os.environ.get("PATH", os.defpath), **cadena()},
        input=manifiesto,
        capture_output=True,
        timeout=PLAZO_S,
        check=True,
    )
    return hecho.stdout


def _cotejar(
    orden: Sequence[str], cwd: Path, plazo: float, entorno: Mapping[str, str] | None = None
) -> subprocess.CompletedProcess[str]:
    """Lanza la orden del cotejo con la raíz de prueba en el lugar de la de las fuentes.

    Returns:
        Lo que devuelve la orden real del producto.
    """
    con_raiz = {**(entorno or {}), RAIZ_DE_PRUEBA: cadena()[RAIZ_DE_PRUEBA]}
    return ejecutar_con_plazo([orden[0], PRECARGA, *orden[1:]], cwd, plazo, con_raiz)


def cotejo_con_la_raiz_de_prueba() -> AbstractContextManager[object]:
    """Prepara el parche con que el almacén coteja los artefactos de una prueba con la raíz de su cadena.

    Returns:
        El parche, sin aplicar: quien lo pide lo aplica y lo retira con su caso.
    """
    return mock.patch.object(almacen_artefactos, "ejecutar_con_plazo", _cotejar)
