"""Los tramos ya aplicados de una composición, para que otro ciclo la retome sin repetirlos.

Componer aplica al almacén de Cursos, en orden, los conjuntos pendientes y el conjunto vigente de cada fuente. Cada
tramo parte de un almacén admitido y deja otro. Si el ciclo se cortaba o fallaba después, ese trabajo se perdía con el
área. Con la carpeta que fija el supervisor (`VARIABLE`), cada tramo deja una fila en la tabla (`TABLA`) y, si cambió
el almacén, su resultado en esa carpeta, fuera del área.

Una fila dice la fuente, el tipo de tramo, la firma del conjunto aplicado y la identidad del almacén de partida y la
del resultado. Otra composición que llega a un tramo con el mismo almacén de partida y el mismo conjunto toma el
resultado guardado en vez de aplicarlo otra vez. La identidad de un almacén es la huella de su control, que indexa
todos sus bytes, y la de su recibo de admisión; un resultado guardado solo se usa si conserva esa identidad y supera
la misma comprobación de admisión que el almacén de partida. La firma del conjunto vigente son los bytes de su
archivo, de su informe de admisión y de su procedencia (`firma_del_vigente`).

Una fila no basta para dar un tramo por hecho: antes, quien compone repite las comprobaciones de integridad que haría
al aplicarlo (`retomar`, con `integro`). Si no pasan, el tramo se aplica, y un conjunto o un original alterado falla
igual que sin esta tabla.

De cada fuente solo se conserva en disco el resultado de su último tramo: el anterior se retira cuando el siguiente lo
sustituye. Si la tabla acredita varios tramos seguidos, se retoma desde el último que tiene su resultado; si no lo
tiene, la fuente se aplica entera desde su almacén de partida. Lo retomado conserva el corte con que se aplicó: nada se
evalúa de nuevo ni cambia de fecha.

Sin la variable (una ejecución en el Mac, un ensayo) no se guarda ni se retoma nada. Tampoco en la composición de
contraste (`veredictos_vigencia.VARIABLE`), que lo aplica y lo audita todo.
"""

import hashlib
import json
import os
import shutil
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from plataforma_datos.comun.entrada_salida import escribir_bytes_entero
from plataforma_datos.cursos import admision_catalogo as admision
from plataforma_datos.cursos import almacen_catalogo as almacen
from plataforma_datos.cursos import veredictos_vigencia

# La carpeta privada del job donde quedan la tabla y los resultados; la fija solo el supervisor del ciclo operativo.
VARIABLE = "FARO_TRAMOS_DE_COMPOSICION"
TABLA = "tramos.json"
# Lo que hizo la última composición con la tabla: qué tramos retomó y cuáles aplicó. Lo lee el supervisor.
USO = "uso.json"
VERSION = 1
PENDIENTE = "pendiente"
VALIDADO = "validado"
TIPOS = (PENDIENTE, VALIDADO)
FUENTES = ("hp_life", "cibervoluntarios", "claude_academy", "fundae", "barcelonactiva")
CAMPOS = frozenset({"fuente", "tipo", "firma", "desde", "hasta", "carpeta", "corte"})
MAX_TRAMOS = 512
MAX_TABLA_BYTES = 1024 * 1024
SIN_CONJUNTO = "sin-conjunto"
# Lo que acredita el conjunto vigente de una fuente junto a su archivo: el informe de su admisión y su procedencia.
ARCHIVOS_DE_LA_ADMISION = ("validacion.json", "procedencia-admitida.json")
_HEX = frozenset("0123456789abcdef")
_LARGO_SHA = 64


def _sha(contenido: bytes) -> str:
    return hashlib.sha256(contenido).hexdigest()


def _es_sha(valor: object) -> bool:
    return isinstance(valor, str) and len(valor) == _LARGO_SHA and set(valor) <= _HEX


def firma(valor: object) -> str:
    """Firma un conjunto por su JSON canónico.

    Returns:
        El SHA-256 hexadecimal del valor.
    """
    return _sha(json.dumps(valor, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode())


def firma_de_archivo(ruta: Path) -> str:
    """Firma el conjunto vigente de una fuente por los bytes de su archivo.

    Returns:
        El SHA-256 del archivo, o `SIN_CONJUNTO` si la fuente no tiene conjunto admitido.
    """
    return _sha(ruta.read_bytes()) if ruta.is_file() and not ruta.is_symlink() else SIN_CONJUNTO


def firma_del_vigente(validado: Path, fuente: str) -> str:
    """Firma el conjunto vigente de una fuente por su archivo, el informe de su admisión y su procedencia.

    Returns:
        El SHA-256 de las tres huellas, o `SIN_CONJUNTO` si la fuente no tiene ninguno de los tres archivos.
    """
    huellas = [firma_de_archivo(validado / nombre) for nombre in (fuente + ".json", *ARCHIVOS_DE_LA_ADMISION)]
    return SIN_CONJUNTO if set(huellas) == {SIN_CONJUNTO} else _sha("\n".join(huellas).encode())


def identidad(catalogo: Path) -> str:
    """Identifica un almacén de Cursos por su control, que indexa todos sus bytes, y su recibo de admisión.

    Returns:
        El SHA-256 de las dos huellas.
    """
    partes = [_sha((catalogo / nombre).read_bytes()) for nombre in (almacen.CONTROL, "validacion.json")]
    return _sha("\n".join(partes).encode())


def es_fila(fila: object) -> bool:
    """Dice si una fila de la tabla tiene su forma cerrada.

    Returns:
        Verdadero si lleva exactamente sus campos, con huellas y nombres de las listas del código.
    """
    return (
        isinstance(fila, dict)
        and fila.keys() == CAMPOS
        and fila["fuente"] in FUENTES
        and fila["tipo"] in TIPOS
        and (_es_sha(fila["firma"]) or fila["firma"] == SIN_CONJUNTO)
        and _es_sha(fila["desde"])
        and _es_sha(fila["hasta"])
        and (fila["carpeta"] is None or (isinstance(fila["carpeta"], str) and fila["carpeta"].isalnum()))
        and isinstance(fila["corte"], str)
        and (fila["carpeta"] is not None or fila["hasta"] == fila["desde"])
    )


def leer_tabla(carpeta: Path) -> list[dict[str, Any]]:
    """Lee las filas con su forma; una tabla ausente, ilegible o de otra versión no acredita ningún tramo.

    Returns:
        Las filas válidas, en el orden en que se anotaron.
    """
    ruta = carpeta / TABLA
    try:
        if ruta.is_symlink() or not ruta.is_file() or ruta.stat().st_size > MAX_TABLA_BYTES:
            return []
        documento = json.loads(ruta.read_bytes())
    except (OSError, ValueError):
        return []
    if not isinstance(documento, dict) or documento.get("version") != VERSION:
        return []
    filas = documento.get("tramos")
    return [fila for fila in filas if es_fila(fila)][:MAX_TRAMOS] if isinstance(filas, list) else []


def escribir_tabla(carpeta: Path, filas: Sequence[dict[str, Any]]) -> None:
    """Sustituye la tabla entera de una vez: quien la lee nunca ve una fila a medias."""
    documento = {"version": VERSION, "tramos": list(filas)[-MAX_TRAMOS:]}
    escribir_bytes_entero(carpeta / TABLA, json.dumps(documento, sort_keys=True, separators=(",", ":")).encode())


class Tramos:
    """La tabla de una composición y los resultados que conserva; sin carpeta, no guarda ni retoma."""

    def __init__(self, carpeta: Path | None) -> None:
        self.carpeta = carpeta
        self.filas = leer_tabla(carpeta) if carpeta is not None else []
        self.retomados: list[str] = []
        self.aplicados: list[str] = []
        self._identidades: dict[Path, str] = {}

    @classmethod
    def del_entorno(cls) -> "Tramos":
        """Abre la carpeta que fijó el supervisor, si la fijó y existe.

        La composición de contraste lo aplica todo: con su variable, sea cual sea su valor, no se usa la carpeta.

        Returns:
            La tabla de esa carpeta, o una que no guarda nada.
        """
        valor = None if veredictos_vigencia.VARIABLE in os.environ else os.environ.get(VARIABLE)
        carpeta = Path(valor).resolve() if valor else None
        return cls(carpeta if carpeta is not None and carpeta.is_dir() else None)

    def _identidad(self, catalogo: Path) -> str:
        if catalogo not in self._identidades:
            self._identidades[catalogo] = identidad(catalogo)
        return self._identidades[catalogo]

    def _fila(self, fuente: str, paso: tuple[str, str], desde: str) -> dict[str, Any] | None:
        tipo, firma_del_conjunto = paso
        claves = (fuente, tipo, firma_del_conjunto, desde)
        return next(
            (f for f in reversed(self.filas) if (f["fuente"], f["tipo"], f["firma"], f["desde"]) == claves), None
        )

    def _resultado(self, fila: dict[str, Any]) -> Path | None:
        """El almacén que dejó un tramo, si sigue en la carpeta con la identidad anotada y admitido.

        Returns:
            Su ruta, o None si falta o no es el que dice la fila.
        """
        if self.carpeta is None or fila["carpeta"] is None:
            return None
        catalogo = self.carpeta / fila["carpeta"]
        try:
            if identidad(catalogo) != fila["hasta"]:
                return None
            entrada = almacen.solicitud(catalogo)
            validacion = _sha(entrada.validacion_destino.read_bytes())
            admision.exigir_snapshot_admitido(entrada, sha256_validacion=validacion)
        except Exception:
            # Sea cual sea el fallo al cotejarlo, un resultado guardado que no se acredita no se usa: se aplica.
            return None
        self._identidades[catalogo] = fila["hasta"]
        return catalogo

    def retomar(
        self,
        fuente: str,
        partida: Path,
        plan: Sequence[tuple[str, str]],
        integro: Callable[[int], bool] | None = None,
    ) -> tuple[int, Path]:
        """Busca cuántos tramos seguidos del plan de una fuente ya están aplicados sobre este almacén de partida.

        Args:
            fuente: La fuente cuyos tramos se van a aplicar.
            partida: El almacén sobre el que se aplicaría el primero.
            plan: El tipo y la firma del conjunto de cada tramo, en orden.
            integro: Dice si el tramo de esa posición del plan (desde cero) supera las comprobaciones de integridad
                de su aplicación. Solo se consulta para un tramo con fila; si no las supera, ni él ni los
                siguientes se dan por hechos.

        Returns:
            Cuántos tramos del principio del plan no hay que aplicar y el almacén desde el que seguir: el de partida
            si no se retoma ninguno.
        """
        if self.carpeta is None:
            return 0, partida
        hechos, desde_aqui = 0, partida
        actual: Path | None = partida
        huella = self._identidad(partida)
        for numero, paso in enumerate(plan, start=1):
            fila = self._fila(fuente, paso, huella)
            if fila is None or (integro is not None and not integro(numero - 1)):
                break
            huella = fila["hasta"]
            if fila["carpeta"] is not None:
                actual = self._resultado(fila)
            if actual is not None:
                hechos, desde_aqui = numero, actual
        self.retomados += [f"{fuente}:{tipo}" for tipo, _ in plan[:hechos]]
        return hechos, desde_aqui

    def anotar(self, fuente: str, paso: tuple[str, str], partida: Path, resultado: Path, corte: str) -> Path:
        """Anota un tramo recién aplicado y, si cambió el almacén, lleva su resultado a la carpeta.

        Returns:
            El almacén con el que sigue la composición: el resultado, ya en la carpeta, o el mismo de partida.
        """
        self.aplicados.append(f"{fuente}:{paso[0]}")
        if self.carpeta is None:
            return resultado
        conservado = resultado
        try:
            if resultado != partida:
                conservado = self.carpeta / self._nombre_libre()
                shutil.move(resultado, conservado)
            self._anotar_fila(fuente, paso, partida, conservado, corte)
        except OSError:
            # Guardar el tramo ayuda a otro ciclo; si el disco no deja, la composición sigue con su resultado.
            return conservado if conservado.exists() else resultado
        return conservado

    def _anotar_fila(self, fuente: str, paso: tuple[str, str], partida: Path, resultado: Path, corte: str) -> None:
        assert self.carpeta is not None
        tipo, firma_del_conjunto = paso
        desde = self._identidad(partida)
        cambia = resultado != partida
        fila = {
            "fuente": fuente,
            "tipo": tipo,
            "firma": firma_del_conjunto,
            "desde": desde,
            "hasta": self._identidad(resultado) if cambia else desde,
            "carpeta": resultado.name if cambia else None,
            "corte": corte,
        }
        claves = (fuente, tipo, firma_del_conjunto, desde)
        self.filas = [f for f in self.filas if (f["fuente"], f["tipo"], f["firma"], f["desde"]) != claves]
        self.filas.append(fila)
        # Primero la tabla: un corte entre los dos pasos deja una carpeta de más, nunca una fila sin su resultado.
        escribir_tabla(self.carpeta, self.filas)
        if cambia:
            self._retirar_sustituido(fuente, partida)

    def cerrar(self) -> None:
        """Deja dicho qué tramos retomó esta composición y cuáles aplicó; si no hay carpeta o no se puede, nada."""
        if self.carpeta is None:
            return
        uso = {"version": VERSION, "retomados": self.retomados, "aplicados": self.aplicados}
        try:
            escribir_bytes_entero(self.carpeta / USO, json.dumps(uso, sort_keys=True, separators=(",", ":")).encode())
        except OSError:
            return

    def _nombre_libre(self) -> str:
        assert self.carpeta is not None
        usados = {fila["carpeta"] for fila in self.filas}
        return next(
            nombre
            for numero in range(1, 2 * MAX_TRAMOS + 2)
            if (nombre := f"tramo{numero:04d}") not in usados and not (self.carpeta / nombre).exists()
        )

    def _retirar_sustituido(self, fuente: str, partida: Path) -> None:
        """Retira el resultado del tramo anterior de la misma fuente, que el nuevo sustituye; su fila se conserva."""
        if self.carpeta is None or partida.parent != self.carpeta:
            return
        for fila in self.filas:
            if fila["carpeta"] == partida.name and fila["fuente"] == fuente:
                shutil.rmtree(partida, ignore_errors=True)
                self._identidades.pop(partida, None)

    def llevar(self, catalogo: Path, destino: Path) -> None:
        """Lleva el almacén final a la candidata: copia el que conserva la carpeta y mueve cualquier otro."""
        if self.carpeta is not None and catalogo.parent == self.carpeta:
            shutil.copytree(catalogo, destino)
        else:
            shutil.move(catalogo, destino)
