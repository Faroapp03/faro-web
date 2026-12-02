"""Lectura cerrada del progreso durable de la activación de dos ranuras."""

import re
from typing import Any

from plataforma_datos.orquestacion.contrato_activacion import HEX40, HEX64, ID_VERSION, exigir, objeto, texto

FASES = (
    "reservada",
    "subiendo-intermedio",
    "intermedio-subido",
    "promoviendo-intermedio",
    "principal-intermedio-confirmado",
)
_PAQUETE = re.compile(r"[0-9a-f]{16}")


def _version(valor: object) -> None:
    par = objeto(valor, "versionId,deploymentId")
    texto(par["versionId"], ID_VERSION)
    texto(par["deploymentId"], ID_VERSION)


def _artefacto(valor: object) -> None:
    artefacto = objeto(valor, "revisionCodigo,huellaPaquete,sha256Artefacto")
    texto(artefacto["revisionCodigo"], HEX40)
    texto(artefacto["huellaPaquete"], _PAQUETE)
    texto(artefacto["sha256Artefacto"], HEX64)


def leer_identidad_puente(valor: object) -> dict[str, Any]:
    """Valida la identidad privada del pin y el artefacto histórico al que refiere.

    Returns:
        Identidad cerrada del puente.
    """
    identidad = objeto(valor, "intencionId,artefactoHistorico")
    texto(identidad["intencionId"], ID_VERSION)
    _artefacto(identidad["artefactoHistorico"])
    return identidad


def leer_puente(valor: object) -> dict[str, Any]:
    """Valida la respuesta cerrada del puente OIDC, con los dos manifiestos completos.

    Returns:
        Identidad del puente, ranuras y UUID comprobados.
    """
    puente = objeto(valor, "version,identidad,cursos,ranura,ranuras,versionId")
    exigir(type(puente["version"]) is int and puente["version"] == 1 and puente["ranura"] in ("A", "B"))
    texto(puente["versionId"], ID_VERSION)
    _version(puente["cursos"])
    identidad = leer_identidad_puente(puente["identidad"])
    ranuras = objeto(puente["ranuras"], "A,B")
    for entrada in ranuras.values():
        item = objeto(entrada, "revisionCodigo,huellaPaquete,sha256Artefacto,sha256ManifiestoPaquete")
        _artefacto({k: v for k, v in item.items() if k != "sha256ManifiestoPaquete"})
        texto(item["sha256ManifiestoPaquete"], HEX64)
        exigir(item["sha256ManifiestoPaquete"].startswith(item["huellaPaquete"]))
    exigir(ranuras["A"]["revisionCodigo"] == ranuras["B"]["revisionCodigo"])
    activa = ranuras[puente["ranura"]]
    historial = identidad["artefactoHistorico"]
    exigir(
        activa["revisionCodigo"] != historial["revisionCodigo"]
        and activa["huellaPaquete"] == historial["huellaPaquete"]
    )
    return puente


def leer_ancla(valor: object) -> dict[str, Any]:
    """Valida la pareja fijada en la reserva; no atribuye autenticidad a su contenido.

    Returns:
        El ancla cerrada.
    """
    extendida = type(valor) is dict and "generacionAnterior" in valor
    campos = "ranura,principal,cursos,artefacto,candidato,sha256Pareja,sha256ManifiestoPaquete"
    puente = extendida and "puente" in valor
    campos += ",generacionAnterior,actaAnterior" if extendida else ""
    ancla = objeto(valor, campos + (",puente" if puente else ""))
    for nombre in ("artefacto", "candidato"):
        _artefacto(ancla[nombre])
    historico = ancla["artefacto"]
    if puente:
        historico = leer_identidad_puente(ancla["puente"])["artefactoHistorico"]
        exigir(historico["huellaPaquete"] == ancla["artefacto"]["huellaPaquete"])
    if extendida:
        from plataforma_datos.orquestacion.almacen_trabajos import RUN, UUID

        generacion = objeto(ancla["generacionAnterior"], "revisionCodigo,sha256Manifiesto")
        texto(generacion["revisionCodigo"], HEX40)
        texto(generacion["sha256Manifiesto"], HEX64)
        exigir(generacion["revisionCodigo"] == historico["revisionCodigo"])
        acta = objeto(ancla["actaAnterior"], "solicitudId,revisionReserva,runId,huellaRecibo")
        texto(acta["solicitudId"], UUID)
        texto(acta["runId"], RUN)
        texto(acta["huellaRecibo"], HEX64)
        exigir(type(acta["revisionReserva"]) is int and 0 < acta["revisionReserva"] <= 2**53 - 1)
    exigir(ancla["ranura"] in ("A", "B"))
    for nombre in ("principal", "cursos"):
        _version(ancla[nombre])
    for nombre in ("sha256Pareja", "sha256ManifiestoPaquete"):
        texto(ancla[nombre], HEX64)
    exigir(ancla["artefacto"]["revisionCodigo"] == ancla["candidato"]["revisionCodigo"])
    exigir(ancla["artefacto"] != ancla["candidato"])
    exigir(ancla["sha256ManifiestoPaquete"].startswith(ancla["candidato"]["huellaPaquete"]))
    return ancla


def leer_progreso(valor: object) -> dict[str, Any]:
    """Valida fase, revisión, versión intermedia y último paso de la misma intención.

    Returns:
        El progreso cerrado.
    """
    p = objeto(valor, "version,revision,fase,versionIntermedia,deploymentIntermedio,ultimoPaso")
    exigir(type(p["version"]) is int and p["version"] == 1)
    exigir(p["fase"] in FASES and type(p["revision"]) is int and p["revision"] == FASES.index(p["fase"]))
    fase = p["fase"]
    if fase in FASES[FASES.index("intermedio-subido") :]:
        texto(p["versionIntermedia"], ID_VERSION)
    else:
        exigir(p["versionIntermedia"] is None)
    if fase == FASES[-1]:
        texto(p["deploymentIntermedio"], ID_VERSION)
    else:
        exigir(p["deploymentIntermedio"] is None)
    if fase == "reservada":
        exigir(p["ultimoPaso"] is None)
    else:
        campos = "tipo"
        if fase in ("intermedio-subido", "principal-intermedio-confirmado"):
            campos += ",versionId"
        if fase == "principal-intermedio-confirmado":
            campos += ",deploymentId"
        paso = objeto(p["ultimoPaso"], campos)
        exigir(paso["tipo"] == fase)
        if "versionId" in paso:
            exigir(paso["versionId"] == p["versionIntermedia"])
        if "deploymentId" in paso:
            exigir(paso["deploymentId"] == p["deploymentIntermedio"])
    return p
