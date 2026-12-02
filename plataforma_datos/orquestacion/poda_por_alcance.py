"""Calcula la poda de blobs a partir de dos inventarios privados sellados y sus raíces funcionales."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime
from uuid import UUID

from plataforma_datos.orquestacion.claves_almacen_s3 import SHA256
from plataforma_datos.orquestacion.raices_de_retencion import seleccionar

VERSION_UUID = 4
USOS = {"vigente", "anterior", "base", "reanudables", "enCurso", "traza"}
CAMPOS = {
    "version",
    "almacen",
    "politica",
    "lectura",
    "desde",
    "hasta",
    "referenciaInicial",
    "referenciaFinal",
    "fisicos",
    "raices",
    "producto",
    "controles",
    "coberturaCompleta",
    "escritoresCubiertos",
    "sha256LecturasOriginales",
}


def exigir(condicion: object, motivo: str) -> None:
    """Rechaza el informe cerrado si falta una de sus precondiciones.

    Raises:
        ValueError: Cuando no se puede acreditar el dato solicitado.
    """
    if not condicion:
        raise ValueError(motivo)


def sello(documento: object) -> str:
    """Devuelve la huella reproducible de un documento de observación o plan.

    Returns:
        SHA-256 de su representación JSON canónica.
    """
    return hashlib.sha256(
        json.dumps(documento, ensure_ascii=True, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def _sha(valor: object) -> bool:
    return isinstance(valor, str) and SHA256.fullmatch(valor) is not None


def _utc(texto: str) -> datetime:
    exigir(isinstance(texto, str) and texto.endswith("Z"), "El instante debe ser UTC")
    return datetime.fromisoformat(texto)


def _fisicos(mapa: dict) -> None:
    exigir(isinstance(mapa, dict), "Se esperaba un índice por huellas")
    for h, n in mapa.items():
        exigir(_sha(h) and type(n) is int and n >= 0, "Fila de inventario inválida")


def _etiquetas(usos: dict, raices: dict) -> set[str]:
    exigir(isinstance(usos, dict) and usos.keys() == USOS and isinstance(raices, dict), "Falta una clase de raíces")
    elegidas = set()
    for nombre, grupo in usos.items():
        exigir(isinstance(grupo, list) and all(isinstance(s, str) and s in raices for s in grupo), "Raíz sin resolver")
        exigir(len(grupo) == len(set(grupo)), "Raíz repetida dentro de un uso")
        if nombre in {"vigente", "anterior"}:
            exigir({s.partition("/")[0] for s in grupo} == {"generaciones", "artefactos"}, "Entrega incompleta")
        if nombre == "base":
            exigir(bool(grupo) and all(s.startswith("generaciones/") for s in grupo), "Falta la base operativa")
        elegidas.update(grupo)
    return elegidas


def _validar_observacion(obs: dict) -> None:
    exigir(
        isinstance(obs, dict) and obs.keys() == CAMPOS and type(obs["version"]) is int and obs["version"] == 1,
        "Formato de observación inválido",
    )
    exigir(_sha(obs["almacen"]) and _sha(obs["politica"]), "Almacén o política sin identidad")
    exigir(_sha(obs["sha256LecturasOriginales"]), "La captura necesita la huella de sus lecturas originales")
    lectura = UUID(obs["lectura"])
    exigir(lectura.version == VERSION_UUID and str(lectura) == obs["lectura"], "Identificador de lectura inválido")
    exigir(_utc(obs["desde"]) <= _utc(obs["hasta"]), "Observación invertida")
    for nombre in ("coberturaCompleta", "escritoresCubiertos"):
        exigir(type(obs[nombre]) is bool, "Cobertura indeterminada")
    ref = obs["referenciaInicial"]
    exigir(isinstance(ref, dict) and ref.keys() == {"reserva", "sha256"}, "Corte sin referencia")
    exigir(type(ref["reserva"]) is int and ref["reserva"] > 0 and _sha(ref["sha256"]), "Referencia inválida")
    exigir(ref == obs["referenciaFinal"], "La referencia cambió dentro de la observación")
    _fisicos(obs["fisicos"])


def observar(obs: dict) -> dict:
    """Marca los blobs consumidos por las raíces conocidas, incluyendo todo trabajo abierto.

    Returns:
        Partición exacta del inventario y los huecos que impiden usarla para preparar una retirada.
    """
    _validar_observacion(obs)
    usos = seleccionar(obs["producto"], obs["controles"], obs["raices"], _utc(obs["hasta"]))
    elegidas = _etiquetas(usos, obs["raices"])
    fisicos = obs["fisicos"]
    vivas = {}
    for etiqueta, objetos in obs["raices"].items():
        _fisicos(objetos)
        if etiqueta in elegidas:
            exigir(all(fisicos.get(k) == n for k, n in objetos.items()), "Falta un objeto citado o difieren los bytes")
            vivas.update(objetos)
        else:
            exigir(
                all(k not in fisicos or fisicos[k] == n for k, n in objetos.items()),
                "Un objeto histórico tiene otro tamaño",
            )
    fuera = {h: n for h, n in fisicos.items() if h not in vivas}
    return {
        "lectura": obs["lectura"],
        "sha256Observacion": sello(obs),
        "vivos": vivas,
        "fueraDeRaices": fuera,
        "raicesElegidas": sorted(elegidas),
        "usos": usos,
        "coberturaCompleta": obs["coberturaCompleta"],
        "escritoresCubiertos": obs["escritoresCubiertos"],
        "borrados": 0,
    }


def _estado(obs: dict) -> str:
    return sello(
        {k: obs[k] for k in ("almacen", "politica", "referenciaFinal", "fisicos", "raices", "producto", "controles")}
    )


def comparar(primera: dict, segunda: dict) -> dict:
    """Calcula el complemento común de dos capturas independientes incluso con cobertura parcial.

    Returns:
        Identidades de las capturas y coincidencias que siguen fuera de las raíces conocidas en ambas.
    """
    a, b = observar(primera), observar(segunda)
    exigir(
        primera["almacen"] == segunda["almacen"] and primera["politica"] == segunda["politica"],
        "Otro almacén o política",
    )
    exigir(
        primera["lectura"] != segunda["lectura"] and _utc(primera["hasta"]) < _utc(segunda["desde"]),
        "Las observaciones deben ser independientes",
    )
    exigir(
        primera["sha256LecturasOriginales"] != segunda["sha256LecturasOriginales"],
        "No se puede reutilizar la misma prueba de lectura",
    )
    exigir(primera["referenciaFinal"]["reserva"] <= segunda["referenciaInicial"]["reserva"], "La reserva retrocede")
    candidatos = {}
    for h, n in a["fueraDeRaices"].items():
        if h in segunda["fisicos"]:
            exigir(segunda["fisicos"][h] == n, "Tamaño incompatible entre cortes")
            if h in b["fueraDeRaices"]:
                candidatos[h] = n
    return {
        "version": 1,
        "almacen": primera["almacen"],
        "politica": primera["politica"],
        "primera": a["sha256Observacion"],
        "segunda": b["sha256Observacion"],
        "finSegunda": segunda["hasta"],
        "lecturaSegunda": segunda["lectura"],
        "selloLecturaSegunda": segunda["sha256LecturasOriginales"],
        "estadoSegunda": _estado(segunda),
        "candidatos": candidatos,
        "bytes": sum(candidatos.values()),
    }


def planificar(primera: dict, segunda: dict) -> dict:
    """Admite el manifiesto solo al acreditar consumidores y escritores en ambos cortes.

    Returns:
        Manifiesto que debe autorizarse y volver a comprobarse bajo la barrera.
    """
    informe = comparar(primera, segunda)
    exigir(
        all(c["coberturaCompleta"] and c["escritoresCubiertos"] for c in (primera, segunda)),
        "Falta cobertura de consumidores o escritores",
    )
    return informe


def comprobar_bajo_barrera(plan: dict, captura: dict, autorizado: str) -> None:
    """Exige la autorización exacta y revalida el conjunto en una tercera lectura bajo exclusión."""
    exigir(_sha(autorizado) and sello(plan) == autorizado, "Hace falta el SHA-256 exacto autorizado")
    estado = observar(captura)
    exigir(
        captura["almacen"] == plan["almacen"] and captura["politica"] == plan["politica"],
        "Cambio de almacén o política",
    )
    exigir(
        captura["lectura"] != plan["lecturaSegunda"] and _utc(captura["desde"]) > _utc(plan["finSegunda"]),
        "La lectura bajo barrera debe ser nueva",
    )
    exigir(
        captura["sha256LecturasOriginales"] != plan["selloLecturaSegunda"],
        "La barrera reutilizó la misma prueba de observación",
    )
    exigir(_estado(captura) == plan["estadoSegunda"], "El estado cambió antes de adquirir la barrera")
    exigir(estado["coberturaCompleta"] and estado["escritoresCubiertos"], "Cobertura insuficiente en la barrera")
    exigir(
        all(estado["fueraDeRaices"].get(h) == n for h, n in plan["candidatos"].items()),
        "Algún candidato cambió o volvió a estar en uso",
    )
