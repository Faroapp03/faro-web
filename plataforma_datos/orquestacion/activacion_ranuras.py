"""Prepara una fachada intermedia sin cambiar el selector y reconcilia cada acuse incierto."""

from typing import Any, Protocol

from plataforma_datos.orquestacion.cliente_ranuras import ClienteRanuras
from plataforma_datos.orquestacion.contrato_activacion import ERROR, ID_VERSION, ErrorActivacion, exigir, objeto, texto
from plataforma_datos.orquestacion.lectura_ranuras import leer_ancla

MAX_PASOS = 12


class AdaptadorIntermedio(Protocol):
    """Frontera del proveedor; las lecturas deben comprobar ambos deployments y la identidad de inventario."""

    def comprobar_anterior(self, ancla: dict[str, Any], version_cursos: dict[str, str]) -> None:
        """Exige principal anterior y Cursos nuevo al 100 %, con versiones y deployments esperados."""
        ...

    def subir_intermedio(self) -> str:
        """Sube el principal con selector anterior y devuelve el UUID confirmado."""
        ...

    def buscar_intermedio(self) -> list[str]:
        """Busca por intención e inventario intermedio exactos; nunca sube."""
        ...

    def promover_intermedio(self, version: str, deployment_anterior: str) -> None:
        """Promueve el UUID comprobando el deployment anterior inmediatamente antes."""
        ...

    def observar_intermedio(self, version: str, version_cursos: dict[str, str]) -> str:
        """Exige las dos versiones al 100 % y devuelve el deployment del principal."""
        ...


def _paso(cliente: ClienteRanuras, referencia: dict[str, Any], progreso: dict[str, Any], paso: dict[str, Any]) -> str:
    return cliente.paso(referencia, progreso["revision"], paso)["estado"]


def _cursos(valor: object) -> dict[str, str]:
    par = objeto(valor, "versionId,deploymentId")
    texto(par["versionId"], ID_VERSION)
    texto(par["deploymentId"], ID_VERSION)
    return par


def _sonda(
    cliente: ClienteRanuras, referencia: dict[str, Any], ancla: dict[str, Any], version: str, cursos: dict[str, str]
) -> dict[str, Any]:
    esperada = {
        "versionId": version,
        "versionIdCursos": cursos["versionId"],
        "huellaPaquete": ancla["candidato"]["huellaPaquete"],
        "sha256ManifiestoPaquete": ancla["sha256ManifiestoPaquete"],
        "sha256Artefacto": ancla["candidato"]["sha256Artefacto"],
    }
    return cliente.comprobar_reserva(referencia, esperada)


def preparar_intermedia(
    cliente: ClienteRanuras,
    adaptador: AdaptadorIntermedio,
    referencia: dict[str, Any],
    ancla: dict[str, Any],
    version_cursos: dict[str, str],
) -> dict[str, Any]:
    """Prepara y comprueba la reserva; no promueve el selector final.

    Las fases se leen de la autoridad después de cada operación. Una subida incierta solo se reconcilia si
    aparece una única versión con la identidad del inventario; un despliegue incierto solo por lo servido.
    En ambos casos la ausencia de evidencia detiene el trabajo sin repetir el efecto.

    Returns:
        Prueba OIDC cerrada de la reserva servida por la fachada intermedia y Cursos.

    Raises:
        ErrorActivacion: Si el progreso no converge dentro del límite de pasos.
    """
    cursos = _cursos(version_cursos)
    leer_ancla(ancla)
    for _ in range(MAX_PASOS):
        estado = cliente.leer(referencia)
        exigir(estado is not None and estado["ancla"] == ancla)
        progreso = estado["progreso"]
        fase = progreso["fase"]
        if fase == "reservada":
            adaptador.comprobar_anterior(ancla, version_cursos)
            if _paso(cliente, referencia, progreso, {"tipo": "subiendo-intermedio"}) == "aplicado":
                version = adaptador.subir_intermedio()
                texto(version, ID_VERSION)
                confirmado = cliente.leer(referencia)
                exigir(confirmado is not None and confirmado["ancla"] == ancla)
                _paso(cliente, referencia, confirmado["progreso"], {"tipo": "intermedio-subido", "versionId": version})
            continue
        if fase == "subiendo-intermedio":
            adaptador.comprobar_anterior(ancla, version_cursos)
            versiones = adaptador.buscar_intermedio()
            exigir(len(versiones) == 1)
            texto(versiones[0], ID_VERSION)
            _paso(cliente, referencia, progreso, {"tipo": "intermedio-subido", "versionId": versiones[0]})
            continue
        if fase == "intermedio-subido":
            adaptador.comprobar_anterior(ancla, version_cursos)
            version = progreso["versionIntermedia"]
            if _paso(cliente, referencia, progreso, {"tipo": "promoviendo-intermedio"}) == "aplicado":
                adaptador.promover_intermedio(version, ancla["principal"]["deploymentId"])
            continue
        if fase == "promoviendo-intermedio":
            version = progreso["versionIntermedia"]
            deployment = adaptador.observar_intermedio(version, version_cursos)
            texto(deployment, ID_VERSION)
            _paso(
                cliente,
                referencia,
                progreso,
                {"tipo": "principal-intermedio-confirmado", "versionId": version, "deploymentId": deployment},
            )
            continue
        exigir(fase == "principal-intermedio-confirmado")
        version = progreso["versionIntermedia"]
        exigir(adaptador.observar_intermedio(version, version_cursos) == progreso["deploymentIntermedio"])
        return _sonda(cliente, referencia, ancla, version, cursos)
    raise ErrorActivacion(ERROR)
