"""Activación diaria explícita de dos ranuras ya provisionadas con el mismo código."""

import tempfile
from pathlib import Path
from typing import Any

from plataforma_datos.orquestacion.activacion import (
    _confirmar,
    _confirmar_cursos,
    _omitida,
    _preparar,
    _rechazar_sin_efectos,
    _resolver,
)
from plataforma_datos.orquestacion.activacion_cursos_ranuras import publicar_cursos_doble
from plataforma_datos.orquestacion.activacion_selector_ranuras import publicar_selector_final
from plataforma_datos.orquestacion.adaptador_ranuras import AdaptadorRanuras, leer_selector_version
from plataforma_datos.orquestacion.adaptador_versiones import AdaptadorVersiones, ConfiguracionActivacion, version_unica
from plataforma_datos.orquestacion.almacen_artefactos import recuperar_artefacto
from plataforma_datos.orquestacion.almacen_trabajos import AlmacenTrabajos, recuperar_trabajo
from plataforma_datos.orquestacion.cierre_activacion import cumplir_cierre
from plataforma_datos.orquestacion.cliente_mantenimiento import ClienteMantenimientoGitHub
from plataforma_datos.orquestacion.cliente_ranuras import ClienteRanuras
from plataforma_datos.orquestacion.comprobante_ranuras import conservar_comprobante, conservar_retorno
from plataforma_datos.orquestacion.consumidor_activacion import Consumidor
from plataforma_datos.orquestacion.contrato_activacion import (
    ErrorActivacion,
    RechazoPrevioActivacion,
    exigir,
    json_estricto,
)
from plataforma_datos.orquestacion.lectura_activacion import CURSOS, PRINCIPAL, leer_estado
from plataforma_datos.orquestacion.modo_activacion import fijar_modo
from plataforma_datos.orquestacion.montaje_ranuras import construir_montaje
from plataforma_datos.orquestacion.planificacion_ranuras import anclar_anterior, planificar
from plataforma_datos.orquestacion.reintento_activacion import reintento_previsto
from plataforma_datos.orquestacion.sin_cambio_ranuras import acuse_conservado, cerrar_sin_cambio
from plataforma_datos.orquestacion.variante_del_artefacto import descriptor_de_la_variante


def _mismo_trabajo(actual: object, referencia: dict[str, Any]) -> bool:
    if type(actual) is not dict or type(actual.get("trabajo")) is not dict:
        return False
    return all(actual["trabajo"].get(k) == v for k, v in referencia.items())


def _resumen(consumidor: Consumidor) -> dict[str, Any]:
    actual = consumidor.actual
    return {
        "version": 1,
        "fase": actual["fase"],
        **consumidor.referencia(),
        "versionId": actual["versionId"],
        "deploymentId": actual["deploymentId"],
    }


def _montar(
    configuracion: ConfiguracionActivacion,
    almacen: AlmacenTrabajos,
    directorio: Path,
    plan: dict[str, Any],
) -> tuple[dict[str, Any], dict[str, Path]]:
    rutas = {}
    for nombre in ("A", "B"):
        artefacto = plan["artefactos"][nombre]
        ruta = directorio / ("artefacto-" + nombre)
        recuperar_artefacto(
            ruta, artefacto["revisionCodigo"], artefacto["huellaPaquete"], artefacto["sha256Artefacto"], almacen
        )
        rutas[nombre] = ruta
    pareja = construir_montaje(configuracion, plan, rutas, directorio / "montaje", directorio)
    return pareja, rutas


def _plan_desde_ancla(ancla: dict[str, Any]) -> dict[str, Any]:
    previo = {**ancla["principal"], "ranura": ancla["ranura"], "artefacto": ancla["artefacto"]}
    estado = {
        "deploymentId": previo["deploymentId"],
        "versiones": [{"versionId": previo["versionId"], "porcentaje": 100}],
    }
    return planificar(previo, estado, ancla["candidato"])


def _ancla_servida(
    cliente: ClienteRanuras,
    previa: dict[str, Any],
    servicios: tuple[dict[str, Any], dict[str, Any]],
    base: AdaptadorVersiones,
    candidato: dict[str, Any],
) -> tuple[dict[str, Any], dict[str, str], dict[str, Any]]:
    principal, cursos = servicios
    version = version_unica(principal)
    selector = leer_selector_version(base, version)
    if version == previa["versionId"] and version_unica(cursos) == previa["versionIdCursos"]:
        anterior = anclar_anterior(previa, principal, cursos, version, selector)
        versiones_cursos = {"versionId": previa["versionIdCursos"], "deploymentId": previa["deploymentIdCursos"]}
        return anterior, versiones_cursos, {}

    puente = cliente.comprobar_puente()
    ranura = puente["ranura"]
    exigir(selector == f"export const ranuraActiva = '{ranura}';\n".encode() and puente["versionId"] == version)
    exigir(puente["cursos"] == {"versionId": version_unica(cursos), "deploymentId": cursos["deploymentId"]})
    exigir(puente["identidad"]["artefactoHistorico"] == previa["evidencia"]["artefacto"])
    activa = puente["ranuras"][ranura]
    exigir(activa["revisionCodigo"] == candidato["revisionCodigo"])
    anterior = {
        "versionId": version,
        "deploymentId": principal["deploymentId"],
        "ranura": ranura,
        "artefacto": {k: v for k, v in activa.items() if k != "sha256ManifiestoPaquete"},
    }
    return anterior, puente["cursos"], {"puente": puente["identidad"]}


def _preparar_reserva(
    consumidor: Consumidor,
    base: AdaptadorVersiones,
    almacen: AlmacenTrabajos,
    directorio: Path,
    candidato: dict[str, Any],
) -> tuple[dict[str, Any], dict[str, Any], dict[str, Path], str] | dict[str, Any]:
    cliente = ClienteRanuras(consumidor.cliente)
    previa = consumidor.estado["ultimaActivacion"]
    if previa is None or previa.get("fase") != "confirmada":
        raise ErrorActivacion("La primera provisión de dos ranuras requiere un traspaso nativo confirmado.")
    principal = base.operar("estado", servicio=PRINCIPAL.nombre)
    cursos = base.operar("estado", servicio=CURSOS.nombre)
    anterior, versiones_cursos, puente = _ancla_servida(cliente, previa, (principal, cursos), base, candidato)
    plan = planificar(anterior, principal, candidato)
    if plan["accion"] == "sin-cambio":
        exigir(consumidor.cliente.observar_construccion() == anterior["versionId"])
        # También se vuelve a leer Cursos después de la comprobación en el dominio del principal.
        exigir(base.operar("estado", servicio=PRINCIPAL.nombre) == principal)
        exigir(base.operar("estado", servicio=CURSOS.nombre) == cursos)
        prueba = {
            "ranura": anterior["ranura"],
            "artefacto": anterior["artefacto"],
            "principal": {k: anterior[k] for k in ("versionId", "deploymentId")},
            "cursos": versiones_cursos,
            "generacionAnterior": previa["evidencia"]["generacion"],
            "actaAnterior": {
                k: previa["trabajo"][k] for k in ("solicitudId", "revisionReserva", "runId", "huellaRecibo")
            },
            **puente,
        }
        fijar_modo(
            consumidor,
            almacen,
            doble=True,
            modo="recuperar" if consumidor.configuracion.ejecucion.recuperacion_activacion else "activar",
        )
        cerrar_sin_cambio(consumidor, cliente, almacen, prueba)
        return _omitida(consumidor.configuracion, "sin-cambio")
    if plan["accion"] == "requiere-puente":
        raise ErrorActivacion("Un cambio de código requiere un traspaso nativo confirmado antes del ciclo de datos.")
    exigir(plan["accion"] == "preparar" and not consumidor.configuracion.ejecucion.recuperacion_activacion)
    descriptor = descriptor_de_la_variante(candidato, consumidor.configuracion.ejecucion.variante_cloudflare, almacen)
    anterior_descriptor = descriptor_de_la_variante(
        anterior["artefacto"], consumidor.configuracion.ejecucion.variante_cloudflare, almacen
    )
    pareja, rutas = _montar(consumidor.configuracion, almacen, directorio, plan)
    ancla = {
        **puente,
        "ranura": anterior["ranura"],
        "principal": {"versionId": anterior["versionId"], "deploymentId": anterior["deploymentId"]},
        "cursos": versiones_cursos,
        "artefacto": anterior["artefacto"],
        "candidato": candidato,
        "sha256Pareja": pareja["sha256Pareja"],
        "sha256ManifiestoPaquete": descriptor["sha256ManifiestoPaquete"],
        "generacionAnterior": previa["evidencia"]["generacion"],
        "actaAnterior": {k: previa["trabajo"][k] for k in ("solicitudId", "revisionReserva", "runId", "huellaRecibo")},
    }
    doble = AdaptadorRanuras(
        base,
        directorio / "montaje",
        ancla,
        pareja["recursos"],
        (consumidor.cliente, anterior_descriptor["sha256ManifiestoDispositivo"]),
    )
    doble.comprobar_anterior(ancla, ancla["cursos"])
    fijar_modo(consumidor, almacen, doble=True, modo="activar")
    respuesta = cliente.reservar({**consumidor.referencia(), "revisionEsperada": consumidor.estado["revision"]}, ancla)
    exigir(respuesta["estado"] in ("aplicado", "repetido"))
    consumidor.estado = leer_estado(respuesta)
    exigir(consumidor.actual["fase"] == "reservada")
    return ancla, pareja, rutas, anterior_descriptor["sha256ManifiestoDispositivo"]


def _recuperar_reserva(
    consumidor: Consumidor,
    cliente: ClienteRanuras,
    almacen: AlmacenTrabajos,
    directorio: Path,
    candidato: dict[str, Any],
) -> tuple[dict[str, Any], dict[str, Any], dict[str, Path], str]:
    estado = cliente.leer(consumidor.referencia())
    exigir(estado is not None)
    ancla = estado["ancla"]
    exigir(ancla["candidato"] == candidato)
    plan = _plan_desde_ancla(ancla)
    exigir(plan["accion"] == "preparar")
    descriptor = descriptor_de_la_variante(
        ancla["artefacto"], consumidor.configuracion.ejecucion.variante_cloudflare, almacen
    )
    pareja, rutas = _montar(consumidor.configuracion, almacen, directorio, plan)
    exigir(pareja["sha256Pareja"] == ancla["sha256Pareja"])
    return ancla, pareja, rutas, descriptor["sha256ManifiestoDispositivo"]


def _reconciliar_doble(
    consumidor: Consumidor, ranuras: ClienteRanuras, doble: AdaptadorRanuras, ancla: dict[str, Any]
) -> None:
    """Registra como máximo una observación; nunca repite ni lanza un efecto del proveedor."""
    fase = consumidor.actual["fase"]
    if fase == "subiendo-cursos":
        doble.comprobar_anterior(ancla, ancla["cursos"])
        versiones = doble.buscar_cursos()
        exigir(len(versiones) == 1)
        consumidor.transicion("paso", {"tipo": "cursos-subida", "versionIdCursos": versiones[0]})
    elif fase == "promoviendo-cursos":
        _confirmar_cursos(consumidor, doble.base)
    elif fase == "subiendo":
        versiones = doble.buscar_final()
        exigir(len(versiones) == 1)
        consumidor.transicion("paso", {"tipo": "subida", "versionId": versiones[0]})
    elif fase == "promoviendo":
        _confirmar(consumidor, doble.base)
    elif fase == "cursos-confirmado":
        estado = ranuras.leer(consumidor.referencia())
        exigir(estado is not None and estado["ancla"] == ancla)
        progreso = estado["progreso"]
        cursos = {
            "versionId": consumidor.actual["versionIdCursos"],
            "deploymentId": consumidor.actual["deploymentIdCursos"],
        }
        if progreso["fase"] == "subiendo-intermedio":
            doble.comprobar_anterior(ancla, cursos)
            versiones = doble.buscar_intermedio()
            exigir(len(versiones) == 1)
            paso = {"tipo": "intermedio-subido", "versionId": versiones[0]}
            ranuras.paso(consumidor.referencia(), progreso["revision"], paso)
        elif progreso["fase"] == "promoviendo-intermedio":
            version = progreso["versionIntermedia"]
            deployment = doble.observar_intermedio(version, cursos)
            paso = {"tipo": "principal-intermedio-confirmado", "versionId": version, "deploymentId": deployment}
            ranuras.paso(consumidor.referencia(), progreso["revision"], paso)


def activar_dos_ranuras(
    configuracion: ConfiguracionActivacion,
    cliente: ClienteMantenimientoGitHub,
    almacen: AlmacenTrabajos,
    modo: str,
) -> dict[str, Any]:
    """Consume un trabajo conservado; solo el modo explícito usa el protocolo de dos ranuras.

    Returns:
        La fase confirmada por la autoridad; los efectos inciertos no se repiten.

    Raises:
        ErrorActivacion: Si una precondición de la pareja o el reintento no está acreditada.
    """
    ejecucion = configuracion.ejecucion
    exigir((modo == "recuperar") == ejecucion.recuperacion_activacion)
    existente = recuperar_trabajo(ejecucion.solicitud_id, ejecucion.revision_reserva, ejecucion.run_id, almacen)
    exigir(existente is not None)
    indice, recibo = existente
    exigir(indice["revisionCodigo"] == ejecucion.revision_codigo and indice["accion"] == ejecucion.accion)
    consumidor = Consumidor(configuracion, cliente)
    resultado = json_estricto(recibo)["resultado"]
    previo = consumidor.estado["ultimaActivacion"]
    propio = _mismo_trabajo(previo, consumidor.referencia())
    if resultado == "validado" and (propio or modo != "activar"):
        fijar_modo(consumidor, almacen, doble=True, modo=modo)
    cierre = cumplir_cierre(consumidor) if modo == "activar" else None
    if resultado != "validado":
        exigir(modo == "activar")
        if resultado == "sin-pendientes" and reintento_previsto(consumidor.estado["ultimaActivacion"]):
            raise ErrorActivacion("El reintento de un trabajo abandonado exige un protocolo de ranuras confirmado.")
        return _omitida(configuracion, resultado, **({"cierre": cierre} if cierre is not None else {}))
    consumidor.trabajo_conservado = existente
    candidato = indice["artefacto"]
    exigir(type(candidato) is dict)
    if propio and consumidor.actual["fase"] == "confirmada":
        return _resumen(consumidor)
    if (
        not propio
        and modo in ("recuperar", "reconciliar")
        and acuse_conservado(almacen, consumidor.referencia(), indice)
    ):
        return _omitida(configuracion, "sin-cambio")
    if modo == "recuperar" and propio:
        consumidor.transicion("recuperar")
    resultado = _ejecutar_doble(consumidor, almacen, modo, candidato)
    return {**resultado, **({"cierre": cierre} if cierre is not None else {})}


def _ejecutar_doble(
    consumidor: Consumidor, almacen: AlmacenTrabajos, modo: str, candidato: dict[str, Any]
) -> dict[str, Any]:
    configuracion = consumidor.configuracion
    ejecucion = configuracion.ejecucion
    cliente = consumidor.cliente
    propio = _mismo_trabajo(consumidor.estado["ultimaActivacion"], consumidor.referencia())
    try:
        with tempfile.TemporaryDirectory(prefix="activacion-dos-ranuras-", dir=ejecucion.directorio_trabajo) as nombre:
            directorio = Path(nombre)
            base = AdaptadorVersiones(configuracion, directorio)
            ranuras = ClienteRanuras(cliente)
            if propio:
                ancla, pareja, rutas, sha_web = _recuperar_reserva(consumidor, ranuras, almacen, directorio, candidato)
            else:
                exigir(modo in ("activar", "recuperar"))
                preparada = _preparar_reserva(consumidor, base, almacen, directorio, candidato)
                if isinstance(preparada, dict):
                    return preparada
                ancla, pareja, rutas, sha_web = preparada
            conservar_comprobante(consumidor, ranuras, almacen, ancla, directorio / "montaje")
            reserva = "B" if ancla["ranura"] == "A" else "A"
            evidencia = _resolver(consumidor, almacen, rutas[reserva], restaurado=True)
            exigir(evidencia["artefacto"] == ancla["candidato"])
            base.artefacto = {"ruta": str(rutas[reserva]), **evidencia["artefacto"]}
            doble = AdaptadorRanuras(base, directorio / "montaje", ancla, pareja["recursos"], (cliente, sha_web))
            if consumidor.actual["fase"] != "reservada":
                exigir(all(consumidor.actual["evidencia"][k] == v for k, v in evidencia.items()))
                exigir(
                    consumidor.actual["evidencia"]["anterior"]
                    == {"principal": ancla["principal"], "cursos": ancla["cursos"]}
                )
            if modo == "reconciliar":
                _reconciliar_doble(consumidor, ranuras, doble, ancla)
                return _resumen(consumidor)
            if consumidor.actual["fase"] == "reservada":
                doble.comprobar_anterior(ancla, ancla["cursos"])
                _preparar(consumidor, base, evidencia)
            publicar_cursos_doble(consumidor, doble, ancla)
            publicar_selector_final(
                consumidor,
                ranuras,
                doble,
                ancla,
                (_confirmar, lambda progreso: conservar_retorno(consumidor, ranuras, almacen, ancla, progreso)),
            )
    except RechazoPrevioActivacion as error:
        if _mismo_trabajo(consumidor.estado["ultimaActivacion"], consumidor.referencia()):
            _rechazar_sin_efectos(consumidor, error)
        raise
    return _resumen(consumidor)
