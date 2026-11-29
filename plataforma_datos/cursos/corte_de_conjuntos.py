"""El corte propio de un conjunto admitido: el final de su última captura.

Un conjunto pendiente (admitido en un ciclo cuyo paquete no llegó a instalarse) se evalúa después con este corte, no
con el del ciclo que lo aplica: su evaluación no puede ser anterior ni posterior a lo que se consultó. Cuentan las
capturas con recibo del conjunto, las del documento del censo de FUNDAE y las observaciones que el conjunto lleva
dentro (FUNDAE: las fichas de Digitalízate, consultadas después de su listado). Sin estas dos últimas, un pendiente se
evaluaría con un corte anterior a sus propias observaciones o a las de sus altas, y la validación de vigencia lo
rechazaría («Intento/comprobación invertido o posterior a ahora»); como el pendiente no llegaría a instalarse, el
rechazo se repetiría en cada ciclo.

Python estándar; los recibos los lee quien llama (`operacion_fuente`), que conoce dónde se conservan.
"""

from collections.abc import Callable
from datetime import datetime

from plataforma_datos.comun.nucleo import FormatoInesperado, exigir
from plataforma_datos.cursos.tipos_json import ObjetoJson


def capturas_del_conjunto(conjunto: ObjetoJson) -> list[ObjetoJson]:
    """Capturas con recibo que identifican la consulta propia de la fuente.

    También deciden si un conjunto ya se instaló (`operacion_fuente._instalado`); por eso el censo va aparte.

    Returns:
        Recepciones, auxiliares, páginas fallidas, fichas y lecciones con recibo.
    """
    capturas = [
        *conjunto.get("recepciones", []),
        *conjunto.get("auxiliares", {}).values(),
        *conjunto.get("paginas_fallidas", []),
        *conjunto.get("fichas", {}).values(),
        *conjunto.get("fichas_de_ediciones", {}).values(),
    ]
    capturas.extend(c["leccion"] for c in list(capturas) if isinstance(c.get("leccion"), dict))
    return [c for c in capturas if isinstance(c, dict) and c.get("recibo") is not None]


def capturas_del_censo(conjunto: ObjetoJson) -> list[ObjetoJson]:
    """Capturas con recibo del documento del censo de FUNDAE: listas de empresas y fichas de cada una.

    Solo cuentan para el corte: las altas se registran con la observación del censo, cuyo final es el de su ficha.

    Returns:
        Las capturas con recibo; vacía si el conjunto no lleva censo.
    """
    censo = conjunto.get("censo")
    documento = censo.get("documento") if isinstance(censo, dict) else None
    if not isinstance(documento, dict):
        return []
    fichas = documento.get("fichas")
    capturas = [
        documento.get("empresas"),
        documento.get("empresas_baja"),
        *(fichas.values() if isinstance(fichas, dict) else ()),
    ]
    return [c for c in capturas if isinstance(c, dict) and c.get("recibo") is not None]


def fines_de_observaciones(conjunto: ObjetoJson) -> list[str]:
    """Final de cada observación que el conjunto admitido lleva dentro, si las lleva.

    Returns:
        Los `terminado_el` de `observaciones_catalogo`; vacía si el conjunto no lleva observaciones.

    Raises:
        FormatoInesperado: Si una observación declarada no trae su final como texto.
    """
    fines = []
    for fila in conjunto.get("observaciones_catalogo", []):
        observacion = fila.get("observacion") if isinstance(fila, dict) else None
        exigir(
            isinstance(observacion, dict) and isinstance(observacion.get("terminado_el"), str),
            "Observación del conjunto sin final",
            FormatoInesperado,
        )
        fines.append(observacion["terminado_el"])
    return fines


def corte(conjunto: ObjetoJson, fin_de: Callable[[ObjetoJson], str]) -> str:
    """El final de la última captura del conjunto, también de su censo y de sus observaciones.

    Args:
        conjunto: El conjunto admitido.
        fin_de: Lee el `fin_utc` del recibo de una captura.

    Returns:
        Instante UTC con sufijo Z.
    """
    fines = [fin_de(c) for c in (*capturas_del_conjunto(conjunto), *capturas_del_censo(conjunto))]
    fines.extend(fines_de_observaciones(conjunto))
    mayor = max(fines, key=lambda f: datetime.fromisoformat(f.replace("Z", "+00:00")))
    return datetime.fromisoformat(mayor.replace("Z", "+00:00")).isoformat().replace("+00:00", "Z")
