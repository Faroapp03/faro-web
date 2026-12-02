"""Prepara una vuelta hacia delante, verificando el origen histórico y la vigencia actual.

No cambia la referencia ni publica: el recibo resultante debe incorporarse a una nueva reserva y pasar por el
supervisor ordinario antes de mover el selector. Una generación que exige consulta devuelve `actualizar`.
"""

import hashlib
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from plataforma_datos.orquestacion.adaptador_versiones import AdaptadorVersiones, ConfiguracionActivacion, desplegado
from plataforma_datos.orquestacion.almacen_generaciones import recuperar_generacion
from plataforma_datos.orquestacion.almacen_trabajos import AlmacenTrabajos, leer_referencia, recuperar_trabajo
from plataforma_datos.orquestacion.aprovisionar_candidato import aprovisionar_candidato
from plataforma_datos.orquestacion.cliente_mantenimiento import ClienteMantenimientoGitHub
from plataforma_datos.orquestacion.contrato_activacion import exigir, json_estricto, objeto
from plataforma_datos.orquestacion.ejecutor_operativo import _candidato, _entorno
from plataforma_datos.orquestacion.lectura_activacion import CURSOS, PRINCIPAL, leer_estado
from plataforma_datos.orquestacion.lectura_ranuras import leer_ancla
from plataforma_datos.orquestacion.seguimiento_de_comprobaciones import plan_desde_registro


def _origen(
    comprobante: dict[str, Any], cliente: ClienteMantenimientoGitHub, almacen: AlmacenTrabajos
) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any], dict[str, Any]]:
    comprobante = objeto(comprobante, "version,solicitudId,revisionReserva,runId,ancla,pareja")
    exigir(type(comprobante["version"]) is int and comprobante["version"] == 1)
    ancla = leer_ancla(comprobante["ancla"])
    exigir("generacionAnterior" in ancla and "actaAnterior" in ancla)
    pareja = (
        json.dumps(comprobante["pareja"], sort_keys=True, separators=(",", ":"), ensure_ascii=True) + "\n"
    ).encode()
    exigir(hashlib.sha256(pareja).hexdigest() == ancla["sha256Pareja"])
    referencia = leer_referencia(almacen)
    actual = leer_estado(cliente.activacion("leer"))["ultimaActivacion"]
    exigir(actual is not None and actual["fase"] == "confirmada" and not referencia["bloqueoOperativo"])
    identidad = {k: comprobante[k] for k in ("solicitudId", "revisionReserva", "runId")}
    exigir(all(actual["trabajo"][k] == v for k, v in identidad.items()) and referencia["trabajo"] == identidad)
    exigir(actual["evidencia"]["artefacto"] == ancla["candidato"])
    exigir(referencia["baseOperativa"] == referencia["ultimaValidada"] == actual["evidencia"]["generacion"])
    previa = ancla["actaAnterior"]
    encontrada = recuperar_trabajo(previa["solicitudId"], previa["revisionReserva"], previa["runId"], almacen)
    exigir(encontrada is not None)
    indice, recibo = encontrada
    exigir(hashlib.sha256(recibo).hexdigest() == previa["huellaRecibo"])
    artefacto_historico = ancla.get("puente", {}).get("artefactoHistorico", ancla["artefacto"])
    exigir(indice["generacion"] == ancla["generacionAnterior"] and indice["artefacto"] == artefacto_historico)
    contenido = json_estricto(recibo)
    exigir(contenido["resultado"] == "validado" and contenido["huellaPaquete"] == ancla["artefacto"]["huellaPaquete"])
    return ancla, referencia, actual, contenido


def _comprobar_servicio(base: AdaptadorVersiones, cliente: ClienteMantenimientoGitHub, actual: dict[str, Any]) -> None:
    for servicio in (PRINCIPAL, CURSOS):
        exigir(
            desplegado(base, servicio)
            == {"versionId": actual[servicio.version], "deploymentId": actual[servicio.deployment]}
        )
    exigir(cliente.observar_construccion() == actual["versionId"])
    cliente.comprobar_manifiesto_web(
        base.configuracion.origen_publico, actual["evidencia"]["sha256ManifiestoWeb"], version_id=actual["versionId"]
    )


def _hay_revision(raiz: Path) -> bool:
    plan = plan_desde_registro(raiz, datetime.now(UTC))
    # `revisiones` enumera las revisiones manuales incluso sin consulta vencida; el motor las adjudica.
    # La recomposición local tampoco requiere refrescar una fuente.
    return bool(plan.fuentes)


def preparar_reversion(
    configuracion: ConfiguracionActivacion,
    cliente: ClienteMantenimientoGitHub,
    almacen: AlmacenTrabajos,
    comprobante: dict[str, Any],
    directorio: Path,
) -> dict[str, Any]:
    """Restaura ambas generaciones por hash y revalida la anterior con el reloj actual.

    La carpeta `directorio` debe ser nueva y privada. No envía recibos ni cambia R2. Sin frescura suficiente,
    no ejecuta el paquete y deja que el llamador use el ciclo ordinario desde la base operativa actual.

    Returns:
        Resultado cerrado con identidad histórica y fecha del recibo original; nunca reescribe esa fecha.
    """
    exigir(directorio.is_dir() and not directorio.is_symlink() and not any(directorio.iterdir()))
    ancla, referencia, actual, recibo = _origen(comprobante, cliente, almacen)
    ejecucion = configuracion.ejecucion
    exigir(ejecucion.accion == "comprobar-programada" and ejecucion.revisar_paquete_pendiente)
    exigir(not ejecucion.en_paralelo and not ejecucion.reanudar_entradas)
    base = AdaptadorVersiones(configuracion, directorio)
    _comprobar_servicio(base, cliente, actual)
    vieja, vigente = ancla["generacionAnterior"], referencia["baseOperativa"]
    # La generación histórica conserva su revisión; el candidato se construye con el checkout autorizado.
    exigir(vieja != vigente)
    for nombre, generacion in (("anterior", vieja), ("vigente", vigente)):
        recuperar_generacion(directorio / nombre, generacion["revisionCodigo"], generacion["sha256Manifiesto"], almacen)
    candidata = directorio / "candidato"
    aprovisionar_candidato(
        ejecucion.checkout,
        candidata,
        ejecucion.revision_codigo,
        directorio / "anterior",
        vieja["revisionCodigo"],
        vieja["sha256Manifiesto"],
    )
    identidad = {
        "generacionAnterior": vieja,
        "actaAnterior": ancla["actaAnterior"],
        "terminadoEnAnterior": recibo["terminadoEn"],
        "generacionVigente": vigente,
        "versionesServidas": {"principal": actual["versionId"], "cursos": actual["versionIdCursos"]},
    }
    fuente_original = directorio / "anterior" / "contenido"
    if _hay_revision(fuente_original):
        exigir(leer_referencia(almacen) == referencia)
        _comprobar_servicio(base, cliente, actual)
        return {"version": 1, "estado": "actualizar", **identidad}
    entorno = _entorno(directorio)
    resultado = json_estricto(_candidato(ejecucion, directorio, entorno, historica=True))
    # La fecha puede cruzar una frontera durante la validación. Se consulta otra vez la generación original, no
    # el registro que el motor acaba de actualizar en la copia candidata.
    if _hay_revision(fuente_original):
        exigir(leer_referencia(almacen) == referencia)
        _comprobar_servicio(base, cliente, actual)
        return {"version": 1, "estado": "actualizar", **identidad}
    exigir(leer_referencia(almacen) == referencia)
    _comprobar_servicio(base, cliente, actual)
    exigir(resultado["resultado"] == "validado")
    return {"version": 1, "estado": "validada", **identidad, "recibo": resultado}
