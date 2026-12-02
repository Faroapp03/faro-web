"""Punto de entrada privado del mantenimiento y su activación explícita por fases.

El runner proporciona su identidad y los tres argumentos del despacho. Las credenciales
del almacén y de OIDC permanecen en el supervisor, separadas del proceso candidato.
"""

import argparse
import json
import os
import re
import subprocess
import sys
from collections.abc import Mapping
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from plataforma_datos.comun.nucleo import RAIZ, ErrorFuente
from plataforma_datos.orquestacion import (
    archivo_diario,
    archivo_peticiones,
    diagnostico_tras_rechazo,
    vigencia_de_la_firma,
)
from plataforma_datos.orquestacion import diario_mantenimiento as diario
from plataforma_datos.orquestacion.activacion import ConfiguracionActivacion, activar_trabajo
from plataforma_datos.orquestacion.almacen_generaciones import guardar_generacion
from plataforma_datos.orquestacion.almacen_s3 import AlmacenS3
from plataforma_datos.orquestacion.almacen_trabajos import inicializar_referencia
from plataforma_datos.orquestacion.cliente_mantenimiento import ClienteMantenimientoGitHub, ErrorMantenimiento
from plataforma_datos.orquestacion.contrato_activacion import RechazoSinEfecto
from plataforma_datos.orquestacion.ejecutor_operativo import (
    VARIANTES_CLOUDFLARE,
    ConfiguracionEjecutorOperativo,
    ejecutar_trabajo,
)
from plataforma_datos.orquestacion.reanudacion_de_entradas import ReanudacionNoDisponible
from plataforma_datos.orquestacion.salud_mantenimiento import diagnostico
from plataforma_datos.orquestacion.transferir_generacion import configuracion_privada

ERROR_GENERICO = "Mantenimiento no confirmado: revisa la configuración y el estado privado del trabajo."
ERROR_VARIANTE = (
    "Mantenimiento no iniciado: declara en FARO_CLOUDFLARE_VARIANTE la variante de Cloudflare de la instalación, "
    "oficial o privado."
)
PLAZO_GIT_S = 30
# La salida estándar del supervisor llega al registro del job, que es público. Del resumen confirmado solo se imprimen
# estos campos, y solo con la versión del formato o una palabra de lista cerrada: la identidad de la ejecución
# (solicitud, reserva y run) y la de Cloudflare (versión y despliegue) no salen por aquí. El workflow lee `resultado`
# y `firma`: el estado del certificado de la clave diaria (vigencia_de_la_firma.ESTADOS), sin sus días ni su fecha.
CAMPOS_PUBLICOS = ("version", "fase", "estado", "resultado", "cierre", "firma")
MAX_VERSION_PUBLICA = 99
_PALABRA_CERRADA = re.compile(r"[a-z]+(?:-[a-z]+){0,5}")


class VarianteNoDeclarada(ValueError):
    """La instalación no declara una variante de Cloudflare admitida; no se abre ninguna conexión."""


def _checkout_limpio(checkout: Path, revision: str) -> None:
    """Exige el commit del evento y sus archivos versionados intactos en el checkout privado.

    Raises:
        ValueError: Si la raíz o el commit no coinciden con los autorizados.
        subprocess.SubprocessError: Si Git no confirma un árbol versionado intacto a tiempo.
    """
    entorno = {
        "PATH": os.defpath,
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_NO_REPLACE_OBJECTS": "1",
        "GIT_TERMINAL_PROMPT": "0",
        "GIT_NO_LAZY_FETCH": "1",
    }
    for argumentos, esperado in (
        (["rev-parse", "--show-toplevel"], str(checkout)),
        (["rev-parse", "HEAD"], revision),
        (["diff", "--quiet", "--no-ext-diff", "HEAD", "--"], ""),
    ):
        resultado = subprocess.run(
            ["git", "-C", str(checkout), *argumentos],
            env=entorno,
            capture_output=True,
            check=True,
            text=True,
            timeout=PLAZO_GIT_S,
        )
        if resultado.stdout.rstrip("\n") != esperado:
            raise ValueError(ERROR_GENERICO)


def configuracion_ejecucion(
    checkout: Path, directorio_trabajo: Path, entorno: Mapping[str, str], *, recuperacion: bool = False
) -> ConfiguracionEjecutorOperativo:
    """Valida la identidad del runner y el despacho antes de abrir conexiones privadas.

    Returns:
        Identidad actual real del supervisor, ligada al checkout y al modo explícito.

    Raises:
        ValueError: Si el contexto del runner o los argumentos no corresponden al protocolo.
        VarianteNoDeclarada: Si la instalación no declara una variante de Cloudflare admitida.
    """
    if entorno.get("GITHUB_ACTIONS") != "true" or entorno.get("GITHUB_EVENT_NAME") != "workflow_dispatch":
        raise ValueError(ERROR_GENERICO)
    revision = entorno.get("GITHUB_SHA", "")
    reserva = entorno.get("FARO_REVISION_RESERVA", "")
    if re.fullmatch(r"[0-9a-f]{40}", revision) is None or re.fullmatch(r"[1-9][0-9]{0,15}", reserva) is None:
        raise ValueError(ERROR_GENERICO)
    variante = entorno.get("FARO_CLOUDFLARE_VARIANTE", "")
    if variante not in VARIANTES_CLOUDFLARE:
        raise VarianteNoDeclarada(ERROR_VARIANTE)
    checkout = checkout.resolve(strict=True)
    workspace = entorno.get("GITHUB_WORKSPACE", "")
    if not workspace or Path(workspace).resolve(strict=True) != checkout or checkout != RAIZ.resolve():
        raise ValueError(ERROR_GENERICO)
    # Solo «si» descarga las fuentes en paralelo; cualquier otro valor, o ninguno, deja la serie. La lista de fuentes
    # que se quedan en serie (separadas por comas) solo cuenta con el paralelo: en serie se ignora, aunque exista.
    en_paralelo = entorno.get("FARO_FUENTES_EN_PARALELO") == "si"
    en_serie = entorno.get("FARO_FUENTES_EN_SERIE", "") if en_paralelo else ""
    reanudar_entradas = entorno.get("FARO_REANUDAR_ENTRADAS", "no")
    if reanudar_entradas not in ("si", "no"):
        raise ValueError(ERROR_GENERICO)
    configuracion = ConfiguracionEjecutorOperativo(
        checkout=checkout,
        directorio_trabajo=directorio_trabajo,
        revision_codigo=revision,
        solicitud_id=entorno.get("FARO_SOLICITUD_ID", ""),
        revision_reserva=int(reserva),
        run_id=entorno.get("GITHUB_RUN_ID", ""),
        run_attempt=entorno.get("GITHUB_RUN_ATTEMPT", ""),
        accion=entorno.get("FARO_ACCION", ""),
        variante_cloudflare=variante,
        recuperacion_activacion=recuperacion,
        revisar_paquete_pendiente=entorno.get("FARO_REVISAR_PAQUETE_PENDIENTE") == "si",
        reanudar_entradas=reanudar_entradas == "si",
        en_paralelo=en_paralelo,
        fuentes_en_serie=tuple(fuente.strip() for fuente in en_serie.split(",") if fuente.strip()),
        # Solo «si» conserva la generación por tramos de la base; cualquier otro valor, o ninguno, deja el formato v1.
        almacen_incremental=entorno.get("FARO_ALMACEN_INCREMENTAL") == "si",
    )
    _checkout_limpio(checkout, revision)
    return configuracion


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    acciones = parser.add_subparsers(dest="accion", required=True)
    for nombre in ("ejecutar", "reanudar", "activar", "reconciliar", "recuperar"):
        accion = acciones.add_parser(nombre)
        accion.add_argument("checkout", type=Path)
        accion.add_argument("directorio_trabajo", type=Path)
        accion.add_argument("--registro", type=Path, help="Diario privado JSONL del supervisor y del almacén.")
        if nombre in ("activar", "reconciliar", "recuperar"):
            accion.add_argument("--configuracion-cloudflare", type=Path, required=True)
            accion.add_argument("--configuracion-cloudflare-cursos", type=Path, required=True)
            accion.add_argument("--origen-publico", required=True)
            accion.add_argument(
                "--dos-ranuras", action="store_true", help="Activación diaria con pareja A/B ya provisionada."
            )
    diagnostico_local = acciones.add_parser(
        "diagnosticar-rechazo", help="Comprobar el candidato del rechazo ya cerrado."
    )
    diagnostico_local.add_argument("directorio_trabajo", type=Path)
    diagnostico_local.add_argument("revision")
    diagnostico_local.add_argument("run")
    registro = acciones.add_parser("registro", help="Leer el diario privado conservado por un job.")
    registro.add_argument("run")
    registro.add_argument("--intento", default="1")
    registro.add_argument("--operacion", choices=archivo_diario.OPERACIONES, default="ejecutar")
    peticiones = acciones.add_parser("peticiones", help="Leer el registro de peticiones conservado por un job.")
    peticiones.add_argument("run")
    peticiones.add_argument("--intento", default="1")
    peticiones.add_argument("--operacion", choices=archivo_diario.OPERACIONES, default="ejecutar")
    peticiones.add_argument("--servidor", help="Solo las peticiones a ese servidor.")
    peticiones.add_argument("--solo-protestas", action="store_true", help="Solo las protestas del servidor.")
    peticiones.add_argument("--solo-errores", action="store_true", help="Solo errores HTTP, de red o sin enviar.")
    inicializar = acciones.add_parser("inicializar")
    inicializar.add_argument("generacion", type=Path)
    inicializar.add_argument("--revision-generacion", required=True)
    inicializar.add_argument("--sha256-manifiesto", required=True)
    return parser


def raiz_del_ciclo(configuracion: ConfiguracionEjecutorOperativo) -> Path:
    """La instalación que el motor rellena en este job, donde quedan las lecturas del ciclo.

    Es el candidato del directorio `run-<ejecución>-1` que crea `ejecutor_operativo` al iniciar; una orden que no
    lee fuentes (activar, reconciliar, recuperar, reanudar un recibo) no lo crea, y su parte dice que no hubo lecturas.

    Returns:
        La ruta del candidato, exista o no.
    """
    return configuracion.directorio_trabajo.resolve() / f"run-{configuracion.run_id}-1" / "candidato"


def _firma_del_ciclo(entorno: Mapping[str, str], codigo: Path) -> str | None:
    """Anota en el diario lo que le queda al certificado de la clave diaria con que este ciclo firma la web.

    Solo si el ciclo trae clave: sin ella no hay nada que anotar, salvo que la web del código lleve la raíz de las
    firmas. Entonces la construcción no podría firmar, y el ciclo lo dice aquí, antes de restaurar la base y de
    descargar ninguna fuente. Los días van al diario privado; el estado, de lista cerrada, también al resumen público.

    Returns:
        El estado del certificado, o None si el entorno no trae la clave diaria ni la web la exige.

    Raises:
        FaltaLaClaveDiaria: Si la web del código lleva la raíz de las firmas y el entorno no trae la clave diaria.
    """
    estado, dias = vigencia_de_la_firma.vigencia(entorno, datetime.now(UTC))
    if estado == vigencia_de_la_firma.SIN_CLAVE:
        if vigencia_de_la_firma.lleva_raiz(codigo):
            diario.anotar("firma-diaria", estado)
            raise vigencia_de_la_firma.FaltaLaClaveDiaria
        return None
    diario.anotar("firma-diaria", estado, **({} if dias is None else {"dias": dias}))
    return estado


def _ejecutar(argumentos: argparse.Namespace, entorno: Mapping[str, str]) -> dict[str, Any]:
    with diario.paso("configuracion"):
        configuracion = configuracion_ejecucion(
            argumentos.checkout, argumentos.directorio_trabajo, entorno, recuperacion=argumentos.accion == "recuperar"
        )
        almacen_config = configuracion_privada(entorno)
    firma = _firma_del_ciclo(entorno, argumentos.checkout) if argumentos.accion == "ejecutar" else None
    with AlmacenS3(almacen_config) as almacen:
        try:
            with (
                diario.paso("supervisor"),
                ClienteMantenimientoGitHub(
                    entorno.get("FARO_ACTUALIZACION_ORIGEN", ""),
                    entorno.get("ACTIONS_ID_TOKEN_REQUEST_URL", ""),
                    entorno.get("ACTIONS_ID_TOKEN_REQUEST_TOKEN", ""),
                ) as cliente,
            ):
                try:
                    resumen = _operar(argumentos, configuracion, cliente, almacen)
                except (ErrorMantenimiento, OSError):
                    if argumentos.accion != "ejecutar" or not argumentos.registro:
                        raise
                    with argumentos.registro.open(encoding="utf-8") as eventos:
                        decision = diagnostico(eventos)["accion"]
                    if decision != "reenviar-recibo-conservado":
                        raise
                    diario.anotar("recuperacion", "iniciada", accion=decision)
                    resumen = ejecutar_trabajo(configuracion, cliente, almacen, reanudar=True)
                diario.anotar(
                    "operacion", "resultado", resultado=resumen.get("resultado"), faseFinal=resumen.get("fase")
                )
                return resumen if firma is None else {**resumen, "firma": firma}
        finally:
            _archivar_registros(argumentos, configuracion, almacen)


def _archivar_registros(
    argumentos: argparse.Namespace, configuracion: ConfiguracionEjecutorOperativo, almacen: AlmacenS3
) -> None:
    """Archiva el registro de peticiones del ciclo y después el diario, que así lleva anotado cómo fue lo primero."""
    ejecucion = archivo_diario.Ejecucion(configuracion.run_id, configuracion.run_attempt, argumentos.accion)
    if argumentos.accion == "ejecutar":
        # Solo esta orden lanza el motor que consulta las fuentes; nunca lanza un error ni cambia el resultado.
        archivo_peticiones.archivar(raiz_del_ciclo(configuracion), almacen, ejecucion)
    if argumentos.registro and argumentos.registro.exists():
        try:
            archivo_diario.archivar(argumentos.registro, almacen, ejecucion, raiz_del_ciclo(configuracion))
        except (OSError, ValueError):
            # Una incidencia al archivar no autoriza repetir un efecto ya confirmado.
            diario.anotar("archivo-diario", "pendiente", copia="log-del-job")


def _operar(
    argumentos: argparse.Namespace,
    configuracion: ConfiguracionEjecutorOperativo,
    cliente: ClienteMantenimientoGitHub,
    almacen: AlmacenS3,
) -> dict[str, Any]:
    if argumentos.accion in ("activar", "reconciliar", "recuperar"):
        activacion = ConfiguracionActivacion(
            ejecucion=configuracion,
            configuracion_cloudflare=argumentos.configuracion_cloudflare,
            configuracion_cloudflare_cursos=argumentos.configuracion_cloudflare_cursos,
            origen_publico=argumentos.origen_publico,
        )
        return activar_trabajo(
            activacion,
            cliente,
            almacen,
            reconciliar=argumentos.accion == "reconciliar",
            recuperar=argumentos.accion == "recuperar",
            dos_ranuras=argumentos.dos_ranuras,
        )
    return ejecutar_trabajo(configuracion, cliente, almacen, reanudar=argumentos.accion == "reanudar")


def _leer_archivado(argumentos: argparse.Namespace, almacen: AlmacenS3) -> str:
    """Lo que piden las órdenes de lectura: el diario tal cual, o la tabla del registro de peticiones.

    Returns:
        El texto que se imprime.
    """
    ejecucion = archivo_diario.Ejecucion(argumentos.run, argumentos.intento, argumentos.operacion)
    if argumentos.accion == "registro":
        return archivo_diario.leer(almacen, *ejecucion)
    intentos, descartadas = archivo_peticiones.leer(almacen, ejecucion)
    filtro = archivo_peticiones.Filtro(argumentos.servidor, argumentos.solo_protestas, argumentos.solo_errores)
    return archivo_peticiones.tabla(intentos, filtro, descartadas)


def resumen_publico(resumen: Mapping[str, Any]) -> dict[str, Any]:
    """Lo que del resumen confirmado sale por la salida estándar, que es pública.

    Vale para el candidato y para la activación: de cualquier resumen solo pasan los campos de CAMPOS_PUBLICOS, y un
    valor que no sea la versión del formato o una palabra de lista cerrada tampoco pasa.

    Returns:
        Los campos públicos del resumen; conserva `resultado`, que es lo que lee el workflow.
    """
    publico: dict[str, Any] = {}
    for campo in CAMPOS_PUBLICOS:
        valor = resumen.get(campo)
        if campo == "version":
            admitido = type(valor) is int and 0 < valor <= MAX_VERSION_PUBLICA
        else:
            admitido = isinstance(valor, str) and _PALABRA_CERRADA.fullmatch(valor) is not None
        if admitido:
            publico[campo] = valor
    return publico


def _habilitar_diagnostico(argumentos: argparse.Namespace, resumen: dict, entorno: Mapping[str, str]) -> None:
    salida = entorno.get("GITHUB_OUTPUT")
    if not salida:
        return
    if resumen.get("_diagnostico") == diagnostico_tras_rechazo.OMITIDO_SIN_GENERACION:
        estado = diagnostico_tras_rechazo.OMITIDO_SIN_GENERACION
    elif diagnostico_tras_rechazo.guardar_marca(argumentos.directorio_trabajo, resumen, entorno.get("GITHUB_SHA", "")):
        estado = "disponible"
    else:
        return
    try:
        with Path(salida).open("a", encoding="utf-8") as archivo:
            archivo.write(f"diagnostico_local={estado}\n")
    except OSError:
        # Un rechazo ya confirmado sigue siendo el resultado del trabajo.
        pass


def main(argv: list[str] | None = None) -> int:
    """Imprime solo los campos públicos de un resumen confirmado; los errores no revelan rutas ni secretos.

    Returns:
        Cero cuando se confirma la operación; uno ante fallo o resultado incierto.
    """
    argumentos = _parser().parse_args(argv)
    try:
        if argumentos.accion == "diagnosticar-rechazo":
            try:
                totales = diagnostico_tras_rechazo.ejecutar(
                    argumentos.directorio_trabajo, argumentos.revision, argumentos.run
                )
            except Exception:
                print("Diagnóstico del rechazo interrumpido.", file=sys.stderr)
                return 1
            print(json.dumps(totales, separators=(",", ":")))
            return 0
        if argumentos.accion in ("registro", "peticiones"):
            with AlmacenS3(configuracion_privada(os.environ)) as almacen:
                print(_leer_archivado(argumentos, almacen), end="")
            return 0
        if argumentos.accion == "inicializar":
            with AlmacenS3(configuracion_privada(os.environ)) as almacen:
                guardar_generacion(
                    argumentos.generacion, argumentos.revision_generacion, argumentos.sha256_manifiesto, almacen
                )
                resumen = inicializar_referencia(
                    {
                        "revisionCodigo": argumentos.revision_generacion,
                        "sha256Manifiesto": argumentos.sha256_manifiesto,
                    },
                    almacen,
                )
        else:
            identidad = {"operacion": argumentos.accion}
            for nombre, patron, campo in (
                ("GITHUB_RUN_ID", r"[1-9][0-9]{0,15}", "run"),
                ("GITHUB_RUN_ATTEMPT", r"[1-9][0-9]{0,15}", "intento"),
                ("GITHUB_SHA", r"[0-9a-f]{40}", "revisionCodigo"),
                ("FARO_REVISION_RESERVA", r"[1-9][0-9]{0,15}", "reserva"),
            ):
                valor = os.environ.get(nombre, "")
                if re.fullmatch(patron, valor):
                    identidad[campo] = valor
            with diario.abrir(argumentos.registro, identidad):
                resumen = _ejecutar(argumentos, os.environ)
            if argumentos.accion == "ejecutar":
                _habilitar_diagnostico(argumentos, resumen, os.environ)
    except (
        VarianteNoDeclarada,
        RechazoSinEfecto,
        ReanudacionNoDisponible,
        archivo_peticiones.RegistroAusente,
        vigencia_de_la_firma.FaltaLaClaveDiaria,
    ) as error:
        # Su texto solo nombra la variable que falta o el motivo del rechazo: no contiene rutas, cuerpos ni secretos.
        print(error, file=sys.stderr)
        return 1
    except (ErrorFuente, OSError, ValueError, RecursionError, subprocess.SubprocessError):
        print(ERROR_GENERICO, file=sys.stderr)
        return 1
    print(json.dumps(resumen_publico(resumen), ensure_ascii=False, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
