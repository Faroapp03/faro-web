"""Acuse privado de un trabajo cuyos datos ya servían ambos Workers al iniciarse su activación."""

from __future__ import annotations

import hashlib
import json
from typing import TYPE_CHECKING, Any

from plataforma_datos.orquestacion.almacen_trabajos import MAX_CONTROL_BYTES, RUN, UUID
from plataforma_datos.orquestacion.contrato_activacion import HEX40, HEX64, exigir, json_estricto, objeto, texto
from plataforma_datos.orquestacion.controles_confirmados import escribir_confirmado
from plataforma_datos.orquestacion.lectura_ranuras import _version, leer_identidad_puente

if TYPE_CHECKING:
    from plataforma_datos.orquestacion.almacen_trabajos import AlmacenTrabajos
    from plataforma_datos.orquestacion.cliente_ranuras import ClienteRanuras
    from plataforma_datos.orquestacion.consumidor_activacion import Consumidor


def _clave(ref: dict[str, Any]) -> str:
    return f"sin-cambio-activacion/v1/{ref['solicitudId']}/{ref['revisionReserva']}/{ref['runId']}.json"


def acuse_conservado(almacen: AlmacenTrabajos, ref: dict[str, Any], indice: dict[str, Any]) -> bool:
    """Lee el acuse archivado de una ejecución concreta.

    Returns:
        Si ya se cerró con el mismo recibo y el mismo artefacto.
    """
    lectura = almacen.leer_control(_clave(ref), MAX_CONTROL_BYTES)
    if lectura is None:
        return False
    doc = objeto(json_estricto(lectura[0]), "version,solicitud,comprobacion,generacion")
    exigir(type(doc["version"]) is int and doc["version"] == 1 and doc["solicitud"] == ref)
    prueba = doc["comprobacion"]
    con_puente = type(prueba) is dict and "puente" in prueba
    campos = "tipo,ranura,principal,cursos,artefacto,huellaRecibo,generacionAnterior,actaAnterior"
    prueba = objeto(prueba, campos + (",puente" if con_puente else ""))
    exigir(prueba["tipo"] == "sin-cambio" and prueba["ranura"] in ("A", "B"))
    for rol in ("principal", "cursos"):
        _version(prueba[rol])
    exigir(prueba["artefacto"] == indice["artefacto"])
    exigir(prueba["huellaRecibo"] == indice["recibo"]["sha256"] and doc["generacion"] == indice["generacion"])
    previa = prueba["artefacto"]
    if con_puente:
        previa = leer_identidad_puente(prueba["puente"])["artefactoHistorico"]
        exigir(previa["huellaPaquete"] == prueba["artefacto"]["huellaPaquete"])
    generacion = objeto(prueba["generacionAnterior"], "revisionCodigo,sha256Manifiesto")
    texto(generacion["sha256Manifiesto"], HEX64)
    texto(generacion["revisionCodigo"], HEX40)
    exigir(generacion["revisionCodigo"] == previa["revisionCodigo"])
    anterior = objeto(prueba["actaAnterior"], "solicitudId,revisionReserva,runId,huellaRecibo")
    texto(anterior["solicitudId"], UUID)
    texto(anterior["runId"], RUN)
    texto(anterior["huellaRecibo"], HEX64)
    exigir(type(anterior["revisionReserva"]) is int and 0 < anterior["revisionReserva"] < ref["revisionReserva"])
    return True


def cerrar_sin_cambio(
    consumidor: Consumidor, autoridad: ClienteRanuras, almacen: AlmacenTrabajos, observados: dict[str, Any]
) -> None:
    """Cierra la marca exacta, conserva la publicación anterior y archiva el acuse por creación condicional."""
    existente = consumidor.trabajo_conservado
    exigir(existente is not None)
    indice, bruto = existente
    huella = hashlib.sha256(bruto).hexdigest()
    exigir(huella == indice["recibo"]["sha256"] and indice["artefacto"] == observados["artefacto"])
    ref = consumidor.referencia()
    comprobacion = {"tipo": "sin-cambio", "huellaRecibo": huella, **observados}
    solicitud = {**ref, "revisionEsperada": consumidor.estado["revision"]}
    exigir(autoridad.confirmar_sin_cambio(solicitud, comprobacion) in ("aplicado", "repetido"))
    doc = {"version": 1, "solicitud": ref, "comprobacion": comprobacion, "generacion": indice["generacion"]}
    contenido = (json.dumps(doc, sort_keys=True, separators=(",", ":")) + "\n").encode()
    exigir(len(contenido) <= MAX_CONTROL_BYTES)
    escribir_confirmado(_clave(ref), contenido, None, almacen)
