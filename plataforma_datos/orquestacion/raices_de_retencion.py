"""Identifica las raíces de producto y de traza que siguen siendo consumidoras de blobs."""

from collections import defaultdict
from datetime import datetime

from plataforma_datos.orquestacion.guardado_del_retorno import _exigir as exigir
from plataforma_datos.orquestacion.guardado_del_retorno import caducado
from plataforma_datos.orquestacion.punto_de_retorno import DIAS_DE_BUSQUEDA, MAX_LOTES

TRAZA = {"trabajos", "diarios", "peticiones", "inventarios", "evidencias", "diagnosticos"}
CON_CLASE = TRAZA | {"entradas", "retorno", "generaciones", "artefactos", "agrupaciones"}


def _entrega(entrada: dict) -> list[str]:
    g, a = entrada["generacion"], entrada["artefacto"]
    return [f"generaciones/{g['sha256Manifiesto']}.json", f"artefactos/{a['sha256Artefacto']}.json"]


def _lotes(bases: set[str], fecha: datetime, controles: dict) -> set[str]:
    por_base = defaultdict(list)
    for k, j in controles.items():
        if not k.startswith("entradas/v1/bases/"):
            continue
        base, dia = j["base"]["sha256Manifiesto"], j["dia"]
        exigir(k == f"entradas/v1/bases/{base}/{dia}.json", "El puntero diario discrepa de su contenido")
        edad = (fecha.date() - datetime.strptime(dia, "%Y-%m-%d").date()).days
        if base in bases and 0 <= edad < DIAS_DE_BUSQUEDA:
            por_base[base].append(k)
    return {k for grupo in por_base.values() for k in sorted(grupo, reverse=True)[:MAX_LOTES]}


def _retornos(catalogos: set[str], fecha: datetime, controles: dict) -> set[str]:
    salida = set()
    for catalogo in catalogos:
        for version in (2, 1):
            k = f"retorno/v{version}/catalogos/{catalogo}.json"
            if k in controles:
                exigir(
                    controles[k]["base"] == catalogo and controles[k]["version"] == version,
                    "Identidad de retorno inválida",
                )
                if not caducado(controles[k], fecha):
                    salida.add(k)
                break
    return salida


def seleccionar(producto: dict, controles: dict, marcas: dict, fecha: datetime) -> dict:
    """Usa los selectores de lectura del producto, conserva las trazas y admite pines de trabajos en curso.

    Los manifiestos, artefactos, catálogos y controles de cada captura proceden de su lector autenticado.
    Una base con un código futuro desconocido conserva prudentemente un retorno potencialmente compatible.

    Returns:
        Etiquetas cuya unión física hay que conservar en esta captura.
    """
    vigente, anterior = producto["vigente"], producto["anterior"]
    base = producto["baseOperativa"]["sha256Manifiesto"]
    bases = {base, vigente["generacion"]["sha256Manifiesto"], anterior["generacion"]["sha256Manifiesto"]}
    catalogos = {producto["catalogoPorGeneracion"][h] for h in bases}
    exigir(all(k.partition("/")[0] in CON_CLASE for k in marcas), "Familia de consumidores desconocida")
    selectores = {
        k for k in marcas if k.startswith(("entradas/v1/bases/", "retorno/v1/catalogos/", "retorno/v2/catalogos/"))
    }
    exigir(selectores == controles.keys(), "Falta la lectura íntegra de un selector de reanudación")
    recuperables = _lotes(bases, fecha, controles) | _retornos(catalogos, fecha, controles)
    return {
        "vigente": _entrega(vigente),
        "anterior": _entrega(anterior),
        "base": [f"generaciones/{base}.json"],
        "reanudables": sorted(recuperables),
        "enCurso": sorted(producto["pinesDeTrabajos"]),
        "traza": sorted(k for k in marcas if k.partition("/")[0] in TRAZA),
    }
