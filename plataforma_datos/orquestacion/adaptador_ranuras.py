"""Adaptador privado para versiones de un montaje de dos ranuras ya verificado."""

import hashlib
import os
import shutil
from pathlib import Path
from typing import Any

from plataforma_datos.orquestacion.adaptador_versiones import (
    MAX_ADAPTADOR_BYTES,
    PLAZO_ADAPTADOR_S,
    AdaptadorVersiones,
    desplegado,
    solicitud_json_privada,
)
from plataforma_datos.orquestacion.cliente_mantenimiento import ClienteMantenimientoGitHub
from plataforma_datos.orquestacion.contrato_activacion import HEX64, ID_VERSION, exigir, json_estricto, objeto, texto
from plataforma_datos.orquestacion.lectura_activacion import CURSOS, PRINCIPAL
from plataforma_datos.orquestacion.lectura_ranuras import leer_ancla
from plataforma_datos.orquestacion.procesos import ejecutar_con_plazo


def leer_selector_version(base: AdaptadorVersiones, version: str) -> bytes:
    """Lee el módulo canónico del UUID exacto por el adaptador privado del proveedor.

    Returns:
        Bytes del selector comprobados contra la huella de la respuesta.
    """
    texto(version, ID_VERSION)
    nodo = shutil.which("node")
    exigir(nodo is not None)
    configuracion = base.configuracion
    solicitud = {
        "configuracion": str(configuracion.configuracion_cloudflare.resolve()),
        "configuracionCursos": str(configuracion.configuracion_cloudflare_cursos.resolve()),
        "versionId": version,
    }
    with solicitud_json_privada(base.directorio, ".selector-version-", solicitud) as nombre:
        entorno = {"PATH": os.environ.get("PATH", os.defpath), "TMPDIR": str(base.directorio)}
        for clave in ("CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"):
            if clave in os.environ:
                entorno[clave] = os.environ[clave]
        resultado = ejecutar_con_plazo(
            [
                nodo,
                str(configuracion.ejecucion.checkout / "herramientas/cloudflare/leer-selector-version.ts"),
                nombre,
            ],
            configuracion.ejecucion.checkout,
            PLAZO_ADAPTADOR_S,
            entorno,
        )
    exigir(resultado.returncode == 0 and 0 < len(resultado.stdout.encode()) <= MAX_ADAPTADOR_BYTES)
    respuesta = objeto(json_estricto(resultado.stdout), "versionId,selector,sha256Selector")
    exigir(respuesta["versionId"] == version and type(respuesta["selector"]) is str)
    contenido = respuesta["selector"].encode()
    texto(respuesta["sha256Selector"], HEX64)
    exigir(hashlib.sha256(contenido).hexdigest() == respuesta["sha256Selector"])
    exigir(contenido in (b"export const ranuraActiva = 'A';\n", b"export const ranuraActiva = 'B';\n"))
    return contenido


class AdaptadorRanuras:
    """Utiliza el adaptador oficial para lecturas/despliegues y la CLI cerrada para una subida por recurso."""

    def __init__(
        self,
        base: AdaptadorVersiones,
        montaje: Path,
        ancla: dict[str, Any],
        recursos: dict[str, Any],
        web_anterior: tuple[ClienteMantenimientoGitHub, str],
    ) -> None:
        self.base = base
        self.montaje = montaje
        self.ancla = leer_ancla(ancla)
        self.recursos = recursos
        self.cliente, self.sha_web_anterior = web_anterior
        texto(self.sha_web_anterior, HEX64)

    def comprobar_anterior(self, ancla: dict[str, Any], version_cursos: dict[str, str]) -> None:
        """Exige los dos servicios y la web anterior antes de cualquier nuevo efecto."""
        exigir(ancla == self.ancla)
        principal = desplegado(self.base, PRINCIPAL)
        exigir(principal == ancla["principal"] and desplegado(self.base, CURSOS) == version_cursos)
        self._comprobar_web(principal["versionId"])

    def _comprobar_web(self, version: str) -> None:
        configuracion = self.base.configuracion
        exigir(self.cliente.observar_construccion() == version)
        self.cliente.comprobar_manifiesto_web(configuracion.origen_publico, self.sha_web_anterior, version_id=version)

    def _subir(self, recurso: str) -> str:
        nodo = shutil.which("node")
        exigir(nodo is not None and recurso in ("principal/A", "principal/B", "cursos"))
        configuracion = self.base.configuracion
        solicitud = {
            "version": 1,
            "montaje": str(self.montaje),
            "sha256Pareja": self.ancla["sha256Pareja"],
            "recurso": recurso,
            "intencionId": configuracion.ejecucion.solicitud_id,
            "configuracion": str(configuracion.configuracion_cloudflare.resolve()),
            "configuracionCursos": str(configuracion.configuracion_cloudflare_cursos.resolve()),
        }
        with solicitud_json_privada(self.base.directorio, ".subida-ranuras-", solicitud) as nombre:
            entorno = {"PATH": os.environ.get("PATH", os.defpath), "TMPDIR": str(self.base.directorio)}
            for clave in ("CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"):
                if clave in os.environ:
                    entorno[clave] = os.environ[clave]
            resultado = ejecutar_con_plazo(
                [
                    nodo,
                    str(configuracion.ejecucion.checkout / "herramientas/cloudflare/subir-ranuras.ts"),
                    nombre,
                ],
                configuracion.ejecucion.checkout,
                PLAZO_ADAPTADOR_S,
                entorno,
            )
        exigir(resultado.returncode == 0 and 0 < len(resultado.stdout.encode()) <= MAX_ADAPTADOR_BYTES)
        respuesta = objeto(json_estricto(resultado.stdout), "version,recurso,sha256Pareja,sha256Inventario,versionId")
        exigir(type(respuesta["version"]) is int and respuesta["version"] == 1)
        exigir(respuesta["recurso"] == recurso and respuesta["sha256Pareja"] == self.ancla["sha256Pareja"])
        exigir(respuesta["sha256Inventario"] == self.recursos[recurso]["sha256Inventario"])
        texto(respuesta["versionId"], ID_VERSION)
        return respuesta["versionId"]

    def subir_cursos(self) -> str:
        """Sube el Worker de Cursos que conserva ambas ranuras.

        Returns:
            UUID emitido por el proveedor.
        """
        return self._subir("cursos")

    def buscar_cursos(self) -> list[str]:
        """Reconcilia solo el inventario del Worker de Cursos.

        Returns:
            UUID coincidentes; la ausencia o duplicidad es incierta.
        """
        versiones = self.base.operar("versiones", servicio="cursos")["versiones"]
        intencion = self.base.configuracion.ejecucion.solicitud_id
        huella = self.recursos["cursos"]["sha256Inventario"]
        return [v["versionId"] for v in versiones if v["tag"] == intencion and v["message"] == huella]

    def subir_intermedio(self) -> str:
        """Sube la fachada de dos ranuras con el selector anterior.

        Returns:
            UUID emitido por el proveedor.
        """
        return self._subir("principal/" + self.ancla["ranura"])

    def subir_final(self) -> str:
        """Sube la misma pareja con el selector de la ranura candidata.

        Returns:
            UUID emitido por el proveedor.
        """
        return self._subir("principal/" + ("B" if self.ancla["ranura"] == "A" else "A"))

    def buscar_final(self) -> list[str]:
        """Reconcilia solo el inventario del selector candidato.

        Returns:
            UUID coincidentes; la ausencia o duplicidad es incierta.
        """
        ranura = "B" if self.ancla["ranura"] == "A" else "A"
        return self._buscar("principal/" + ranura)

    def _buscar(self, recurso: str) -> list[str]:
        versiones = self.base.operar("versiones", servicio="principal")["versiones"]
        intencion = self.base.configuracion.ejecucion.solicitud_id
        huella = self.recursos[recurso]["sha256Inventario"]
        return [v["versionId"] for v in versiones if v["tag"] == intencion and v["message"] == huella]

    def buscar_intermedio(self) -> list[str]:
        """Busca solo la intención y el hash del inventario de la fachada intermedia.

        Returns:
            UUID que coinciden; la ausencia o duplicidad es incierta.
        """
        return self._buscar("principal/" + self.ancla["ranura"])

    def promover_intermedio(self, version: str, deployment_anterior: str) -> None:
        """Promueve una única vez la versión intermedia con la precondición del despliegue anterior."""
        self.base.operar("desplegar", servicio="principal", versionId=version, anteriorDeploymentId=deployment_anterior)

    def observar_intermedio(self, version: str, version_cursos: dict[str, str]) -> str:
        """Coteja ambas versiones y la web anterior antes de acreditar el deployment.

        Returns:
            UUID del despliegue intermedio.
        """
        principal = desplegado(self.base, PRINCIPAL)
        exigir(principal["versionId"] == version and desplegado(self.base, CURSOS) == version_cursos)
        self._comprobar_web(version)
        return principal["deploymentId"]
