"""Las comprobaciones de integridad que un tramo retomado debe superar: las mismas que haría su aplicación.

Aplicar el conjunto vigente de una fuente empieza por leerlo (`operacion_fuente.leer_validado`): su informe admitido,
la huella del conjunto, su procedencia y su reproducción desde los originales. Aplicar cualquier conjunto, vigente o
pendiente, lee además por su huella los originales que cita. Un tramo con fila en la tabla (`tramos_de_composicion`)
no se aplica, así que esas comprobaciones se repiten aquí antes de darlo por hecho.

Si alguna no pasa, el tramo no se retoma: la composición lo aplica y el mismo conjunto u original alterado falla en
su aplicación, con el mismo error y en el mismo tramo que sin tabla. Por eso aquí ningún fallo sale como error.
"""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

from plataforma_datos.cursos import operacion_fuente


def referencias(valor: object) -> Iterator[dict[str, Any]]:
    """Las referencias a originales (un `archivo` con su `sha256`) que cita un conjunto, a cualquier profundidad.

    Yields:
        Cada referencia, en el orden del documento.
    """
    if isinstance(valor, dict):
        if isinstance(valor.get("archivo"), str) and isinstance(valor.get("sha256"), str):
            yield valor
        for interior in valor.values():
            yield from referencias(interior)
    elif isinstance(valor, list):
        for interior in valor:
            yield from referencias(interior)


def cotejar_originales(fuente: str, original: Path, conjunto: object) -> None:
    """Lee por su huella cada original que cita el conjunto, una vez cada uno.

    Raises:
        FormatoInesperado: Si uno falta, no es un archivo regular propio o no conserva su huella.
    """
    vistos: set[tuple[str, str]] = set()
    for referencia in referencias(conjunto):
        clave = (referencia["archivo"], referencia["sha256"])
        if clave not in vistos:
            vistos.add(clave)
            operacion_fuente.leer_conservado(original, referencia, maximo_bytes=operacion_fuente.limite_cuerpo(fuente))


def tramo_integro(fuente: str, raiz: Path, pendiente: object | None) -> bool:
    """Dice si un tramo con fila supera las comprobaciones de integridad de su aplicación.

    Args:
        fuente: La fuente del tramo.
        raiz: La instalación que se compone.
        pendiente: El conjunto pendiente del tramo, ya leído por su huella; None si es el del conjunto vigente.

    Returns:
        Verdadero si el conjunto y los originales que cita son los admitidos. Falso ante cualquier fallo.
    """
    original, _, _ = operacion_fuente.rutas_de_la_fuente(fuente, raiz)
    try:
        conjunto = operacion_fuente.leer_validado(fuente, raiz) if pendiente is None else pendiente
        cotejar_originales(fuente, original, conjunto)
    except Exception:
        # Sea cual sea el fallo, un tramo que no acredita sus entradas no se da por hecho: se aplica, y es su
        # aplicación la que falla, igual que sin tabla.
        return False
    return True
