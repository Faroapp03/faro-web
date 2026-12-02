"""Promoción del selector final después de comprobar la reserva por la vía OIDC."""

from collections.abc import Callable
from typing import Any

from plataforma_datos.orquestacion.activacion_ranuras import MAX_PASOS, preparar_intermedia
from plataforma_datos.orquestacion.adaptador_ranuras import AdaptadorRanuras
from plataforma_datos.orquestacion.adaptador_versiones import AdaptadorVersiones
from plataforma_datos.orquestacion.cliente_ranuras import ClienteRanuras
from plataforma_datos.orquestacion.consumidor_activacion import Consumidor
from plataforma_datos.orquestacion.contrato_activacion import ERROR, ID_VERSION, ErrorActivacion, exigir, texto


def _probar_intermedia(
    consumidor: Consumidor, cliente: ClienteRanuras, adaptador: AdaptadorRanuras, ancla: dict[str, Any]
) -> dict[str, Any]:
    actual = consumidor.actual
    cursos = {"versionId": actual["versionIdCursos"], "deploymentId": actual["deploymentIdCursos"]}
    prueba = preparar_intermedia(cliente, adaptador, consumidor.referencia(), ancla, cursos)
    estado = cliente.leer(consumidor.referencia())
    exigir(estado is not None and estado["ancla"] == ancla)
    progreso = estado["progreso"]
    exigir(
        progreso["fase"] == "principal-intermedio-confirmado" and progreso["versionIntermedia"] == prueba["versionId"]
    )
    return progreso


def publicar_selector_final(
    consumidor: Consumidor,
    cliente: ClienteRanuras,
    adaptador: AdaptadorRanuras,
    ancla: dict[str, Any],
    callbacks: tuple[Callable[[Consumidor, AdaptadorVersiones], None], Callable[[dict[str, Any]], None]],
) -> None:
    """Sube y promueve el selector candidato solo tras acreditar la reserva y el UUID intermedio.

    La intención nativa precede a cada efecto. Un acuse perdido solo se reconcilia leyendo inventario o
    estado servido; si falta evidencia no se repite el efecto. El camino de un servicio no usa esta función.

    Raises:
        ErrorActivacion: Si el estado no converge dentro del límite o la intención no está en la fase esperada.
    """
    confirmar, conservar = callbacks
    for _ in range(MAX_PASOS):
        fase = consumidor.actual["fase"]
        if fase == "cursos-confirmado":
            progreso = _probar_intermedia(consumidor, cliente, adaptador, ancla)
            conservar(progreso)
            if consumidor.transicion("paso", {"tipo": "subiendo"}) == "aplicado":
                version = adaptador.subir_final()
                texto(version, ID_VERSION)
                consumidor.transicion("paso", {"tipo": "subida", "versionId": version})
            continue
        if fase == "subiendo":
            versiones = adaptador.buscar_final()
            exigir(len(versiones) == 1)
            texto(versiones[0], ID_VERSION)
            consumidor.transicion("paso", {"tipo": "subida", "versionId": versiones[0]})
            continue
        if fase == "subida":
            progreso = _probar_intermedia(consumidor, cliente, adaptador, ancla)
            conservar(progreso)
            version = consumidor.actual["versionId"]
            if consumidor.transicion("paso", {"tipo": "promoviendo"}) == "aplicado":
                adaptador.promover_intermedio(version, progreso["deploymentIntermedio"])
            continue
        if fase == "promoviendo":
            confirmar(consumidor, adaptador.base)
            continue
        if fase == "confirmada":
            return
        raise ErrorActivacion(ERROR)
    raise ErrorActivacion(ERROR)
