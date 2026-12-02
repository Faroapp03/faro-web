"""Construye una pareja local desde dos artefactos conservados y coteja su manifiesto."""

import shutil
from pathlib import Path
from typing import Any

from plataforma_datos.orquestacion.adaptador_versiones import (
    MAX_ADAPTADOR_BYTES,
    PLAZO_ADAPTADOR_S,
    ConfiguracionActivacion,
)
from plataforma_datos.orquestacion.contrato_activacion import exigir, json_estricto, objeto
from plataforma_datos.orquestacion.planificacion_ranuras import comprobar_pareja
from plataforma_datos.orquestacion.procesos import ejecutar_con_plazo


def construir_montaje(
    configuracion: ConfiguracionActivacion,
    plan: dict[str, Any],
    artefactos: dict[str, Path],
    destino: Path,
    temporal: Path,
) -> dict[str, Any]:
    """Pide al constructor oficial verificar firmas y preparar las dos asignaciones.

    `artefactos` contiene las carpetas A/B ya restauradas por la vía oficial; el constructor verifica cada firma.
    No acepta un montaje ajeno ni una identidad adicional elegida por la petición.

    Returns:
        Resumen cerrado con el SHA de pareja y los inventarios comprobados por el constructor.
    """
    exigir(plan.get("accion") == "preparar" and set(artefactos) == {"A", "B"})
    exigir(not destino.exists() and not destino.is_symlink() and destino.parent == temporal)
    nodo = shutil.which("node")
    exigir(nodo is not None)
    script = configuracion.ejecucion.checkout / "herramientas/cloudflare/dos-ranuras.ts"
    argumentos = [nodo, str(script), "preparar"]
    for nombre in ("A", "B"):
        argumentos.extend(
            [
                "--" + nombre.lower(),
                str(artefactos[nombre]),
                "--sha-" + nombre.lower(),
                plan["artefactos"][nombre]["sha256Artefacto"],
            ]
        )
    argumentos.extend(
        [
            "--perfil-principal",
            str(configuracion.configuracion_cloudflare.resolve()),
            "--perfil-cursos",
            str(configuracion.configuracion_cloudflare_cursos.resolve()),
            "--destino",
            str(destino),
        ]
    )
    resultado = ejecutar_con_plazo(
        argumentos,
        configuracion.ejecucion.checkout,
        PLAZO_ADAPTADOR_S,
        {
            "PATH": str(Path(nodo).parent),
            "TMPDIR": str(temporal),
        },
    )
    exigir(resultado.returncode == 0 and 0 < len(resultado.stdout.encode()) <= MAX_ADAPTADOR_BYTES)
    resumen = objeto(json_estricto(resultado.stdout), "version,ranuras,recursos,sha256Pareja")
    contenido = (destino / "pareja.json").read_bytes()
    comprobada = comprobar_pareja(plan, contenido, resumen["sha256Pareja"])
    exigir(resumen["recursos"] == comprobada["recursos"])
    return comprobada
