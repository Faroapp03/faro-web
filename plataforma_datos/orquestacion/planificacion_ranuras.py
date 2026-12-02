"""Plan local sin efectos para una actualización entre dos ranuras de cálculo.

La llamada presupone ya acreditadas, por la autoridad y el proveedor, la asociación de la versión con su selector y
el artefacto activo. Este módulo no obtiene ni demuestra esas observaciones y no autoriza ningún despliegue.
"""

import hashlib
import re
from typing import Any

from plataforma_datos.orquestacion.adaptador_versiones import version_unica
from plataforma_datos.orquestacion.archivos_de_generacion import MAX_ARCHIVOS
from plataforma_datos.orquestacion.contrato_activacion import (
    HEX40,
    HEX64,
    ID_VERSION,
    exigir,
    json_estricto,
    objeto,
    texto,
)

_RANURAS = ("A", "B")
_PAQUETE = re.compile(r"[0-9a-f]{16}")
_MAX_PAREJA_BYTES = 16_384


def _artefacto(valor: object) -> dict[str, Any]:
    artefacto = objeto(valor, "revisionCodigo,huellaPaquete,sha256Artefacto")
    texto(artefacto["revisionCodigo"], HEX40)
    texto(artefacto["huellaPaquete"], _PAQUETE)
    texto(artefacto["sha256Artefacto"], HEX64)
    return dict(artefacto)


def anclar_anterior(
    activacion: object, principal: object, cursos: object, version_modulos: str, selector: bytes
) -> dict[str, Any]:
    """Cruza una activación ya validada con ambos despliegues y el selector de su UUID exacto.

    El llamador debe obtener `activacion` de la autoridad autenticada y `selector` del contenido de
    `selector.mjs` de `version_modulos`, acreditado por la API versionada del proveedor. Esta función no
    consulta la red ni demuestra que las lecturas aportadas sean auténticas o sigan vigentes.

    Returns:
        Ancla para planificar, que debe fijarse bajo CAS antes de reemplazar la activación anterior.
    """
    exigir(type(activacion) is dict and activacion.get("fase") == "confirmada")
    identidad = activacion.get("versionId")
    despliegue = activacion.get("deploymentId")
    texto(identidad, ID_VERSION)
    texto(despliegue, ID_VERSION)
    exigir(version_unica(principal) == identidad and principal["deploymentId"] == despliegue)
    exigir(version_unica(cursos) == activacion.get("versionIdCursos"))
    exigir(cursos["deploymentId"] == activacion.get("deploymentIdCursos"))
    exigir(version_modulos == identidad)
    formas = {b"export const ranuraActiva = 'A';\n": "A", b"export const ranuraActiva = 'B';\n": "B"}
    exigir(type(selector) is bytes and selector in formas)
    evidencia = activacion.get("evidencia")
    exigir(type(evidencia) is dict)
    return {
        "versionId": identidad,
        "deploymentId": despliegue,
        "ranura": formas[selector],
        "artefacto": _artefacto(evidencia.get("artefacto")),
    }


def planificar(ancla: object, servido: object, candidato: object) -> dict[str, Any]:
    """Ordena los dos artefactos conservando la ranura del principal que sigue en servicio.

    El ancla debe proceder de una lectura autenticada y durable, y acreditar que los módulos de la versión
    efectivamente servida fijan la ranura y el artefacto indicados. El estado debe ser una lectura del proveedor.
    Ambas pruebas son responsabilidad del llamador y deben repetirse en la frontera de cada efecto.

    Returns:
        Plan con las dos asignaciones, o una indicación de que el artefacto es idéntico al ya servido.
    """
    previa = objeto(ancla, "versionId,deploymentId,ranura,artefacto")
    texto(previa["versionId"], ID_VERSION)
    texto(previa["deploymentId"], ID_VERSION)
    activa = previa["ranura"]
    exigir(activa in _RANURAS)
    actual = _artefacto(previa["artefacto"])
    nuevo = _artefacto(candidato)
    exigir(version_unica(servido) == previa["versionId"])
    exigir(servido["deploymentId"] == previa["deploymentId"])
    if actual == nuevo:
        return {"version": 1, "accion": "sin-cambio", "activa": activa, "artefacto": actual}
    reserva = "B" if activa == "A" else "A"
    accion = "preparar" if actual["revisionCodigo"] == nuevo["revisionCodigo"] else "requiere-puente"
    return {
        "version": 1,
        "accion": accion,
        "activa": activa,
        "reserva": reserva,
        "versionId": previa["versionId"],
        "deploymentId": previa["deploymentId"],
        "artefactos": {activa: actual, reserva: nuevo},
    }


def comprobar_pareja(plan: dict[str, Any], contenido: bytes, sha256: str) -> dict[str, Any]:
    """Liga un plan al manifiesto exacto del constructor, sin atribuirse la verificación de sus archivos.

    El llamador debe ejecutar también el verificador oficial del montaje sobre los archivos reales.

    Returns:
        Resumen cerrado de la pareja y los inventarios que el verificador oficial debe acreditar.
    """
    texto(sha256, HEX64)
    exigir(type(contenido) is bytes and len(contenido) <= _MAX_PAREJA_BYTES)
    exigir(hashlib.sha256(contenido).hexdigest() == sha256)
    exigir(plan.get("accion") == "preparar")
    pareja = objeto(json_estricto(contenido), "version,ranuras,recursos")
    exigir(type(pareja["version"]) is int and pareja["version"] == 1)
    ranuras = objeto(pareja["ranuras"], "A,B")
    for nombre in _RANURAS:
        item = objeto(ranuras[nombre], "revisionCodigo,huellaPaquete,sha256Artefacto,sha256ManifiestoPaquete")
        identidad = _artefacto({k: item[k] for k in ("revisionCodigo", "huellaPaquete", "sha256Artefacto")})
        texto(item["sha256ManifiestoPaquete"], HEX64)
        exigir(item["sha256ManifiestoPaquete"].startswith(identidad["huellaPaquete"]))
        exigir(identidad == plan["artefactos"][nombre])
    recursos = objeto(pareja["recursos"], "principal/A,principal/B,cursos")
    for recurso in recursos.values():
        item = objeto(recurso, "archivos,sha256Inventario")
        exigir(type(item["archivos"]) is int and 0 < item["archivos"] <= MAX_ARCHIVOS)
        texto(item["sha256Inventario"], HEX64)
    return {"sha256Pareja": sha256, "recursos": recursos}
