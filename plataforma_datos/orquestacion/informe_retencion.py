"""Informe de retención sobre acuses e inventarios archivados. Solo admite lectura de archivos locales."""

import argparse
import hashlib
import json
import os
import stat
import sys
from datetime import datetime
from pathlib import Path

from plataforma_datos.cursos import almacen_catalogo, tramos_de_composicion
from plataforma_datos.orquestacion.almacen_trabajos import MAX_RECIBO_BYTES
from plataforma_datos.orquestacion.contrato_de_trabajos import _json
from plataforma_datos.orquestacion.entradas_por_fuente import IdentidadEntradas
from plataforma_datos.orquestacion.generacion_operativa import MAX_MANIFIESTO_BYTES, SHA256, leer_manifiesto_generacion
from plataforma_datos.orquestacion.guardado_del_retorno import (
    MAX_INVENTARIO_BYTES,
    MAX_TABLA_BYTES,
    VERSION_CONTROL,
    _validar_control,
    archivos_del_inventario,
    caducado,
    canonico,
    instante,
)
from plataforma_datos.orquestacion.guardado_del_retorno import (
    VERSION as VERSION_RETORNO,
)
from plataforma_datos.orquestacion.lotes_de_entradas import _fuentes_del_lote

MAX_PLAN = 1024 * 1024
PREFIJO = almacen_catalogo.RUTA.as_posix() + "/"
Fila = tuple[str, str, int]


def _exigir(condicion: object) -> None:
    if not condicion:
        raise ValueError("La prueba local de retención no coincide con sus controles")


def _sha(datos: bytes) -> str:
    return hashlib.sha256(datos).hexdigest()


def _lectura(ruta: Path, limite: int) -> bytes:
    absoluta = ruta.absolute()
    _exigir(absoluta.resolve(strict=True) == absoluta)
    descriptor = os.open(absoluta, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK)
    with os.fdopen(descriptor, "rb") as archivo:
        informacion = os.fstat(archivo.fileno())
        _exigir(stat.S_ISREG(informacion.st_mode) and 0 < informacion.st_size <= limite)
        datos = archivo.read(limite + 1)
    _exigir(len(datos) == informacion.st_size)
    return datos


def _documento(ficha: dict, directorio: Path, limite: int = MAX_PLAN) -> tuple[dict, str, int]:
    _exigir(set(ficha) == {"ruta", "sha256"} and SHA256.fullmatch(ficha["sha256"]))
    datos = _lectura(directorio / ficha["ruta"], limite)
    digest = _sha(datos)
    _exigir(digest == ficha["sha256"])
    return _json(datos, limite), digest, len(datos)


def _filas(archivos: list[dict], prefijo: str = "") -> set[Fila]:
    return {(prefijo + fila["ruta"], fila["sha256"], fila["bytes"]) for fila in archivos}


def _medir(filas: set[Fila]) -> dict[str, int]:
    huellas: dict[str, int] = {}
    for _, huella, tamano in filas:
        _exigir(huellas.setdefault(huella, tamano) == tamano)
    return {
        "paresRutaSha256": len(filas),
        "huellas": len(huellas),
        "bytesPorRutaYHuella": sum(f[2] for f in filas),
        "bytesLogicosUnicosPorHuella": sum(huellas.values()),
    }


def _generacion(ficha: dict, referencia: dict, directorio: Path) -> set[Fila]:
    _exigir(set(ficha) == {"ruta", "sha256"} and ficha["sha256"] == referencia["sha256Manifiesto"])
    ruta = (directorio / ficha["ruta"]).absolute()
    _exigir(ruta.name == "manifiesto.json" and ruta.resolve(strict=True) == ruta)
    documento = leer_manifiesto_generacion(ruta.parent, referencia["revisionCodigo"], ficha["sha256"])
    return _filas(documento["archivos"])


def _publicacion(fichas: dict, directorio: Path) -> tuple[dict, str, set[Fila]]:
    _exigir(set(fichas) == {"indice", "recibo", "acta", "manifiesto"})
    indice, _, _ = _documento(fichas["indice"], directorio)
    acta, _, _ = _documento(fichas["acta"], directorio)
    recibo, digest, bytes_recibo = _documento(fichas["recibo"], directorio, MAX_RECIBO_BYTES)
    trabajo = {k: indice[k] for k in ("runId", "solicitudId", "revisionReserva")}
    _exigir(acta["trabajo"] == trabajo and recibo["resultado"] == "validado")
    _exigir(all(recibo[k] == trabajo[k] for k in ("solicitudId", "revisionReserva")))
    _exigir(digest == indice["recibo"]["sha256"] == acta["pruebas"]["sha256_recibo"])
    _exigir(bytes_recibo == indice["recibo"]["bytes"] and indice["revisionCodigo"] == acta["revision"])
    _exigir(recibo["huellaPaquete"] == indice["artefacto"]["huellaPaquete"] == acta["huella_paquete"])
    _exigir(indice["artefacto"]["sha256Artefacto"] == acta["sha256_artefacto"])
    _exigir(set(acta["workers"]) == {"principal", "cursos"})
    for resultado in acta["workers"].values():
        _exigir(resultado["versionId"] and resultado["deploymentId"] and SHA256.fullmatch(resultado["sha256_codigo"]))
    return indice, acta["confirmada_en_utc"], _generacion(fichas["manifiesto"], indice["generacion"], directorio)


def _lote(
    fichas: dict, base: dict, directorio: Path, corte: datetime, *, permitir_archivado: bool = False
) -> tuple[set[Fila], dict]:
    _exigir(set(fichas) == {"acta", "inventario"})
    acta, _, _ = _documento(fichas["acta"], directorio)
    inventario, _, _ = _documento(fichas["inventario"], directorio, MAX_MANIFIESTO_BYTES)
    identidad = IdentidadEntradas(**acta)
    compatible = identidad.campos()["base"] == base
    _exigir((compatible or permitir_archivado) and inventario["usaBase"] is True)
    fuentes, archivos = _fuentes_del_lote(inventario, identidad)
    extrema = max(instante(fuente["observadoEn"]) for fuente in fuentes.values())
    _exigir(extrema <= corte)
    return _filas(archivos), {
        "fuentes": len(fuentes),
        "reserva": identidad.revision_reserva,
        "fecha": identidad.dia,
        "delDiaUtcDelCorte": identidad.dia == corte.date().isoformat(),
        "controlRemotoConDigestDisponible": False,
        "ultimaObservacionUtc": extrema.isoformat(),
        **({"estado": "acreditado" if compatible else "archivado"} if permitir_archivado else {}),
    }


def _identidad_catalogo(filas: set[Fila], prefijo: str) -> str:
    huellas = {ruta: huella for ruta, huella, _ in filas}
    return _sha("\n".join(huellas[prefijo + n] for n in (almacen_catalogo.CONTROL, "validacion.json")).encode())


def _inventario_de_tramo(vinculo: dict, directorio: Path) -> set[Fila]:
    _exigir(set(vinculo) == {"sha256", "bytes"} and SHA256.fullmatch(vinculo["sha256"]))
    tamano = vinculo["bytes"]
    _exigir(type(tamano) is int and 0 < tamano <= MAX_INVENTARIO_BYTES)
    inventario = _json(_lectura(directorio / f"{vinculo['sha256']}.json", MAX_INVENTARIO_BYTES), MAX_INVENTARIO_BYTES)
    canon = canonico(inventario)
    _exigir(len(canon) == tamano and _sha(canon) == vinculo["sha256"])
    return _filas(archivos_del_inventario(inventario), PREFIJO)


def _filas_de_tramos(tramos: list, directorio: Path) -> tuple[set[Fila], int, int]:
    _exigir(type(tramos) is list and 0 < len(tramos) <= tramos_de_composicion.MAX_TRAMOS)
    marcadas, leidos, sin_inventario = set(), {}, 0
    for numero, tramo in enumerate(tramos, start=1):
        inventario = tramo["inventario"]
        cambia = tramo["hasta"] != tramo["desde"]
        local = {k: v for k, v in tramo.items() if k != "inventario"} | {
            "carpeta": f"tramo{numero:04d}" if cambia else None
        }
        _exigir(tramos_de_composicion.es_fila(local))
        if inventario is None:
            sin_inventario += cambia
        else:
            _exigir(cambia)
            digest = inventario["sha256"]
            if digest not in leidos:
                leidos[digest] = inventario["bytes"], _inventario_de_tramo(inventario, directorio)
            tamano, filas = leidos[digest]
            _exigir(tamano == inventario["bytes"] and _identidad_catalogo(filas, PREFIJO) == tramo["hasta"])
            marcadas.update(filas)
    return marcadas, len(leidos), sin_inventario


def _retorno(
    fichas: dict, base: set[Fila], directorio: Path, corte: datetime, *, permitir_archivado: bool = False
) -> tuple[set[Fila], dict]:
    _exigir(set(fichas) == {"control", "tabla", "inventarios"})
    control, _, _ = _documento(fichas["control"], directorio)
    version = control.get("version")
    _exigir(type(version) is int and version in (VERSION_RETORNO, VERSION_CONTROL))
    _exigir(isinstance(control.get("base"), str) and SHA256.fullmatch(control["base"]))
    _validar_control(control, control["base"], version)
    compatible = _identidad_catalogo(base, PREFIJO) == control["base"]
    _exigir(compatible or permitir_archivado)
    tabla, _, _ = _documento(fichas["tabla"], directorio, MAX_TABLA_BYTES)
    canonica = canonico(tabla)
    _exigir(set(tabla) == {"tramos", "version"} and tabla["version"] == 1)
    _exigir({"sha256": _sha(canonica), "bytes": len(canonica)} == control["tabla"])
    marcadas, inventarios, sin_inventario = _filas_de_tramos(tabla["tramos"], directorio / fichas["inventarios"])
    _exigir(tabla["tramos"][0]["desde"] == control["base"] and instante(control["guardadoEn"]) <= corte)
    return marcadas, {
        "tramos": len(tabla["tramos"]),
        "inventarios": inventarios,
        "cambiosSinInventario": sin_inventario,
        "guardadoUtc": control["guardadoEn"],
        "enVentanaDeRetorno": not caducado(control, corte),
        **({"estado": "acreditado" if compatible else "archivado"} if permitir_archivado else {}),
        **({"revisionReserva": control["revisionReserva"]} if version == VERSION_CONTROL else {}),
    }


def _otras_validaciones(
    fichas: list[dict], indices: tuple[dict, dict], referencia: dict, directorio: Path
) -> tuple[set[Fila], int]:
    actual, anterior = indices
    conocidas = (actual["generacion"], anterior["generacion"], referencia["baseOperativa"])
    pendientes = {}
    for citada in (referencia["ultimaValidada"], actual["ultimaValidadaAnterior"]):
        if citada is not None and citada not in conocidas:
            llave = citada["sha256Manifiesto"]
            _exigir(pendientes.setdefault(llave, citada) == citada)
    _exigir(type(fichas) is list and len(fichas) <= len(pendientes))
    filas = set()
    for ficha in fichas:
        filas.update(_generacion(ficha, pendientes.pop(ficha["sha256"]), directorio))
    return filas, len(pendientes)


def informar(ruta: Path) -> dict:
    """Mide el marcado lógico de dos entregas, una base y las entradas de recuperación archivadas.

    Returns:
        Recuentos reproducibles, cobertura y límites de la prueba, sin nombres de objetos ni operaciones de borrado.
    """
    directorio = ruta.parent
    plan = _json(_lectura(ruta, MAX_PLAN), MAX_PLAN)
    obligatorias = {"version", "corteUtc", "vigente", "anterior", "base", "lote", "retorno"}
    parcial = plan.get("parcial", False)
    _exigir(type(parcial) is bool and type(plan["version"]) is int and plan["version"] == 1)
    permitidas = obligatorias | {"otrasValidadas", "parcial"}
    requeridas = obligatorias - ({"lote", "retorno"} if parcial else set())
    _exigir(requeridas <= set(plan) <= permitidas)
    corte = instante(plan["corteUtc"])
    actual, fecha_actual, vigente = _publicacion(plan["vigente"], directorio)
    anterior, fecha_previa, previa = _publicacion(plan["anterior"], directorio)
    _exigir(datetime.fromisoformat(fecha_previa) < datetime.fromisoformat(fecha_actual) <= corte)
    referencia, _, _ = _documento(plan["base"]["referencia"], directorio)
    base = _generacion(plan["base"]["manifiesto"], referencia["baseOperativa"], directorio)
    _exigir(set(plan["base"]) == {"referencia", "manifiesto"})
    otras, no_inventariadas = _otras_validaciones(
        plan.get("otrasValidadas", []), (actual, anterior), referencia, directorio
    )
    raices = {"vigente": vigente, "anterior": previa, "baseOperativa": base}
    datos_lote = {"estado": "no-acreditado"}
    if plan.get("lote") is None:
        _exigir(parcial)
    else:
        lote, datos_lote = _lote(
            plan["lote"], referencia["baseOperativa"], directorio, corte, permitir_archivado=parcial
        )
        raices["loteArchivado" if datos_lote.get("estado") == "archivado" else "lote"] = lote
    datos_retorno = {"estado": "no-acreditado"}
    if plan.get("retorno") is None:
        _exigir(parcial)
    else:
        retorno, datos_retorno = _retorno(plan["retorno"], base, directorio, corte, permitir_archivado=parcial)
        raices["retornoArchivado" if datos_retorno.get("estado") == "archivado" else "retorno"] = retorno
    if otras:
        raices["otrasValidadas"] = otras
    return {
        "version": 1,
        "corteUtc": plan["corteUtc"],
        "ambito": "corte-compuesto-de-inventarios-y-controles-locales",
        "generacionesCitadasSinInventario": no_inventariadas,
        "reservaReferenciaArchivada": referencia["revisionReserva"],
        "vigenteConfirmadaUtc": fecha_actual,
        "anteriorConfirmadaUtc": fecha_previa,
        "raices": {k: _medir(v) for k, v in raices.items()},
        "lote": datos_lote,
        "retorno": datos_retorno,
        "marcadoLogico": _medir(set().union(*raices.values())),
        "inventarioFisicoCompleto": False,
        "cuerposDeTodosLosObjetosVerificados": False,
        "borrados": 0,
        **({"cobertura": "parcial", "objetosBorrables": None} if parcial else {}),
    }


def main() -> int:
    """Imprime el informe o un error cerrado de coherencia.

    Returns:
        Cero si se verifican controles y relaciones documentales del corte local.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path)
    argumentos = parser.parse_args()
    try:
        print(json.dumps(informar(argumentos.plan), ensure_ascii=False, sort_keys=True))
    except (OSError, KeyError, TypeError, ValueError, RecursionError):
        print("Informe de retención no confirmado: falta una prueba local o cambió una huella.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
