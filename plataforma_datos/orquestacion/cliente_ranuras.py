"""Cliente OIDC de las operaciones cerradas de ranuras; sin reintentos ni credenciales nuevas."""

import json
import re
import time
from typing import Any

from plataforma_datos.orquestacion.almacen_trabajos import RUN, UUID
from plataforma_datos.orquestacion.cliente_mantenimiento import (
    MAX_ACTIVACION_BYTES,
    MAX_CONSTRUCCION_BYTES,
    PLAZO_FASE_S,
    RUTA_ACTIVACION,
    RUTA_CONSTRUCCION,
    ClienteMantenimientoGitHub,
    _exigir,
    _restante,
    _solo_errores_cerrados,
)
from plataforma_datos.orquestacion.contrato_activacion import HEX64, ID_VERSION, exigir, objeto, texto
from plataforma_datos.orquestacion.lectura_activacion import leer_estado
from plataforma_datos.orquestacion.lectura_ranuras import leer_ancla, leer_progreso, leer_puente

# El puente devuelve el pin con las dos ranuras y el UUID de la construcción servida.
MAX_PUENTE_BYTES = 2 * 1024
_PAQUETE = re.compile(r"[0-9a-f]{16}")


def _referencia(valor: object) -> dict[str, Any]:
    if type(valor) is dict and set(valor) == {"solicitudId", "revisionReserva", "runId"}:
        texto(valor["runId"], RUN)
        valor = {k: valor[k] for k in ("solicitudId", "revisionReserva")}
    referencia = objeto(valor, "solicitudId,revisionReserva")
    texto(referencia["solicitudId"], UUID)
    exigir(type(referencia["revisionReserva"]) is int and 0 < referencia["revisionReserva"] <= 2**53 - 1)
    return referencia


class ClienteRanuras:
    """Usa el mismo transporte y audiencia OIDC del mantenimiento vigente."""

    def __init__(self, cliente: ClienteMantenimientoGitHub) -> None:
        self.cliente = cliente

    def _pedir(self, documento: dict[str, Any]) -> dict[str, Any]:
        with _solo_errores_cerrados():
            cuerpo = json.dumps(documento, separators=(",", ":"), allow_nan=False).encode()
            _exigir(0 < len(cuerpo) <= MAX_ACTIVACION_BYTES)
            plazo = time.monotonic() + PLAZO_FASE_S
            token = self.cliente._token(plazo)
            resultado = self.cliente._pedir(
                self.cliente._origen + RUTA_ACTIVACION, token, plazo, cuerpo, limite_post=MAX_ACTIVACION_BYTES
            )
            _restante(plazo)
            return resultado

    def reservar(self, solicitud: dict[str, Any], ancla: dict[str, Any]) -> dict[str, Any]:
        """Reserva la pareja; solo un acuse aplicado concede avanzar.

        Returns:
            Respuesta autenticada de la autoridad nativa.
        """
        solicitud = objeto(solicitud, "solicitudId,revisionReserva,runId,revisionEsperada")
        _referencia({k: solicitud[k] for k in ("solicitudId", "revisionReserva")})
        texto(solicitud["runId"], RUN)
        exigir(type(solicitud["revisionEsperada"]) is int and 0 <= solicitud["revisionEsperada"] < 2**53 - 1)
        leer_ancla(ancla)
        respuesta = objeto(
            self._pedir({"operacion": "reservar-ranuras", "solicitud": solicitud, "ancla": ancla}),
            "estado,activacion",
        )
        exigir(respuesta["estado"] in ("aplicado", "repetido", "conflicto", "ocupado"))
        estado = leer_estado(respuesta)
        if respuesta["estado"] in ("aplicado", "repetido"):
            actual = estado["ultimaActivacion"]
            exigir(actual is not None and actual["revisionBase"] == solicitud["revisionEsperada"])
            exigir(all(actual["trabajo"][k] == solicitud[k] for k in ("solicitudId", "revisionReserva", "runId")))
        return respuesta

    def confirmar_sin_cambio(self, solicitud: dict[str, Any], comprobacion: dict[str, Any]) -> str:
        """Confirma solo la marca del mismo recibo conservando la publicación que ya servía esos bytes.

        Returns:
            Estado aplicado o repetido corroborado con todos los campos enviados.
        """
        respuesta = objeto(
            self._pedir({"operacion": "reservar-ranuras", "solicitud": solicitud, "ancla": comprobacion}),
            "estado,solicitud,comprobacion",
        )
        exigir(respuesta["estado"] in ("aplicado", "repetido"))
        exigir(respuesta["solicitud"] == solicitud and respuesta["comprobacion"] == comprobacion)
        return respuesta["estado"]

    def leer(self, referencia: dict[str, Any]) -> dict[str, Any] | None:
        """Lee el ancla y la fase autorizadas para esta ejecución.

        Returns:
            Estado de ranuras o None si la autoridad no lo autoriza.
        """
        respuesta = objeto(
            self._pedir({"operacion": "leer-ranuras", "solicitud": _referencia(referencia)}), "estado,ranuras"
        )
        exigir(respuesta["estado"] == "leido")
        if respuesta["ranuras"] is None:
            return None
        valor = objeto(respuesta["ranuras"], "ancla,progreso")
        return {"ancla": leer_ancla(valor["ancla"]), "progreso": leer_progreso(valor["progreso"])}

    def paso(self, referencia: dict[str, Any], revision: int, paso: dict[str, Any]) -> dict[str, Any]:
        """Registra intención o acuse por CAS; una respuesta repetida no permite repetir un efecto.

        Returns:
            Estado aplicado o repetido y progreso corroborado.
        """
        exigir(type(revision) is int and revision >= 0 and type(paso) is dict)
        respuesta = objeto(
            self._pedir(
                {"operacion": "paso-ranuras", "solicitud": _referencia(referencia), "revision": revision, "paso": paso}
            ),
            "estado,progreso",
        )
        progreso = leer_progreso(respuesta["progreso"])
        exigir(respuesta["estado"] in ("aplicado", "repetido") and progreso["revision"] == revision + 1)
        exigir(progreso["ultimoPaso"] == paso)
        return {"estado": respuesta["estado"], "progreso": progreso}

    def comprobar_puente(self) -> dict[str, Any]:
        """Lee ambas ranuras y UUID mediante el receptor OIDC de solo lectura.

        Returns:
            Identidad cerrada de los dos recursos y sus paquetes.
        """
        with _solo_errores_cerrados():
            plazo = time.monotonic() + PLAZO_FASE_S
            token = self.cliente._token(plazo)
            respuesta = self.cliente._pedir(
                self.cliente._origen + RUTA_CONSTRUCCION + "?prueba=puente",
                token,
                plazo,
                limite_get=MAX_PUENTE_BYTES,
            )
            puente = leer_puente(respuesta)
            _restante(plazo)
            return puente

    def comprobar_reserva(self, referencia: dict[str, Any], esperada: dict[str, str]) -> dict[str, Any]:
        """Contrasta el resultado de la sonda OIDC con la pareja y versiones previamente fijadas.

        Returns:
            Respuesta cerrada de la reserva comprobada.
        """
        referencia = _referencia(referencia)
        esperado = objeto(esperada, "versionId,versionIdCursos,huellaPaquete,sha256ManifiestoPaquete,sha256Artefacto")
        for campo in ("versionId", "versionIdCursos"):
            texto(esperado[campo], ID_VERSION)
        for campo in ("sha256ManifiestoPaquete", "sha256Artefacto"):
            texto(esperado[campo], HEX64)
        texto(esperado["huellaPaquete"], _PAQUETE)
        exigir(esperado["sha256ManifiestoPaquete"].startswith(esperado["huellaPaquete"]))
        ruta = (
            f"{RUTA_CONSTRUCCION}?prueba=reserva&solicitudId={referencia['solicitudId']}"
            f"&revisionReserva={referencia['revisionReserva']}"
        )
        with _solo_errores_cerrados():
            plazo = time.monotonic() + PLAZO_FASE_S
            token = self.cliente._token(plazo)
            respuesta = self.cliente._pedir(
                self.cliente._origen + ruta, token, plazo, limite_get=MAX_CONSTRUCCION_BYTES
            )
            _exigir(type(respuesta.get("version")) is int and respuesta == {"version": 1, **esperado})
            _restante(plazo)
            return respuesta
