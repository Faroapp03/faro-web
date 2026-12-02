"""Interfaz de informe local y contrato de la exclusión que tendría que suministrar un almacén."""

import argparse
import json
from contextlib import AbstractContextManager
from pathlib import Path
from typing import Protocol

from plataforma_datos.orquestacion.poda_por_alcance import (
    comparar,
    comprobar_bajo_barrera,
    exigir,
    observar,
    planificar,
    sello,
)


class TransaccionDePoda(Protocol):
    """La misma autoridad excluye a todos los escritores y revisa la vigencia de su barrera en cada efecto."""

    def lectura(self) -> dict:
        """Obtiene bajo la barrera el estado actual de raíces, escritores registrados y objetos."""

    def acuse(self, huella: str) -> dict | None:
        """Lee el último cursor duradero del manifiesto."""

    def retirar(self, huella: str, tamano: int) -> None:
        """Retira condicionalmente un blob por huella y tamaño si se conserva la exclusión."""

    def confirmar(self, huella: str, progreso: dict) -> None:
        """Guarda el cursor de modo duradero bajo la barrera antes de seguir."""


class AutoridadDePoda(Protocol):
    """Los productores de datos y de controles participan en esta misma exclusión."""

    def exclusiva(self) -> AbstractContextManager[TransaccionDePoda]:
        """Abre la autoridad exclusiva e impide efectos de ejecutores cuyo turno haya caducado."""


def _cursor(acuse: dict | None, objetos: int) -> tuple[int, bool, bool]:
    if acuse is None:
        return 0, False, False
    exigir(set(acuse) == {"siguiente", "pendiente", "completo"}, "Forma del cursor inválida")
    i, p, c = acuse["siguiente"], acuse["pendiente"], acuse["completo"]
    exigir(type(i) is int and 0 <= i <= objetos and type(p) is bool and type(c) is bool, "Cursor fuera del manifiesto")
    exigir((not c or (not p and i == objetos)) and (not p or i < objetos), "Acuse incoherente")
    return i, p, c


def _reconciliar(plan: dict, captura: dict, orden: list[str], cursor: int, pendiente: bool) -> dict:
    fisicos = captura["fisicos"].copy()
    for h in orden[:cursor]:
        exigir(h not in fisicos, "Un blob retirado reapareció; revisar el corte")
        fisicos[h] = plan["candidatos"][h]
    if pendiente:
        h = orden[cursor]
        fisicos.setdefault(h, plan["candidatos"][h])
    # Solo se reponen lógicamente las ausencias que explica el diario; la vista real sigue intacta.
    return captura | {"fisicos": fisicos}


def tramitar(primera: dict, segunda: dict, autoridad: AutoridadDePoda, autorizado: str) -> dict:
    """Tramita un manifiesto con exclusión compartida y un cursor idempotente por objeto.

    Returns:
        Acuse del manifiesto. Al retomar tras una respuesta perdida concilia el objeto en curso antes de seguir.
    """
    plan = planificar(primera, segunda)
    huella = sello(plan)
    exigir(autorizado == huella, "Hace falta la autorización exacta del manifiesto")
    orden = sorted(plan["candidatos"])
    resultado = {"plan": huella, "objetos": len(orden), "bytes": plan["bytes"]}
    with autoridad.exclusiva() as vista:
        cursor, pendiente, completo = _cursor(vista.acuse(huella), len(orden))
        if completo:
            return resultado
        captura = vista.lectura()
        reparada = _reconciliar(plan, captura, orden, cursor, pendiente)
        comprobar_bajo_barrera(plan, reparada, autorizado)
        for i in range(cursor, len(orden)):
            h = orden[i]
            if i != cursor or not pendiente:
                vista.confirmar(huella, {"siguiente": i, "pendiente": True, "completo": False})
            if h in captura["fisicos"]:
                vista.retirar(h, plan["candidatos"][h])
            vista.confirmar(huella, {"siguiente": i + 1, "pendiente": False, "completo": i + 1 == len(orden)})
        if not orden:
            vista.confirmar(huella, {"siguiente": 0, "pendiente": False, "completo": True})
    return resultado


def _sin_duplicados(pares: list[tuple]) -> dict:
    salida = dict(pares)
    exigir(len(salida) == len(pares), "Clave JSON repetida")
    return salida


def leer(ruta: Path) -> dict:
    """Lee un expediente local de observación y rechaza claves repetidas.

    Returns:
        Observación privada en formato JSON.
    """
    with ruta.open(encoding="utf-8") as archivo:
        return json.load(archivo, object_pairs_hook=_sin_duplicados)


def main() -> None:
    """Escribe el informe de una lectura o el plan de dos lecturas independientes en la salida estándar."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("primera", type=Path)
    parser.add_argument("segunda", type=Path, nargs="?")
    args = parser.parse_args()
    primera = leer(args.primera)
    if args.segunda:
        segunda = leer(args.segunda)
        resultado = comparar(primera, segunda)
        if all(c["coberturaCompleta"] and c["escritoresCubiertos"] for c in (primera, segunda)):
            salida = {"modo": "plan", "manifiesto": resultado, "sha256": sello(resultado), "borrados": 0}
        else:
            salida = {
                "modo": "comparacion-parcial",
                "sinRaizEnAmbas": resultado["candidatos"],
                "bytes": resultado["bytes"],
                "manifiestoAutorizable": None,
                "borrados": 0,
            }
    else:
        salida = {"modo": "informe", "informe": observar(primera)}
    print(json.dumps(salida, ensure_ascii=False, sort_keys=True, separators=(",", ":")))


if __name__ == "__main__":
    main()
