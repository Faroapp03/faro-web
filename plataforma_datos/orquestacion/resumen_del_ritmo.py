"""Lo que el ciclo negoció con cada servidor: el resumen por servidor y el registro de sus peticiones.

Al cerrar las descargas (`descargas_en_paralelo`), en serie y en paralelo y antes de que se retire la carpeta de
turnos, `cerrar_descargas` suma los registros de ritmo de todos los procesos (`ritmo_adaptativo.resumir_registros`) y
reúne sus peticiones, una línea por intento (`registro_de_peticiones.reunir`), en un archivo aparte. El informe de la
actualización los recoge (`recoger`) y se lleva el archivo consigo (`adjuntar`). Si algo de esto falla, se anota y el
ciclo sigue: el registro nunca decide el resultado de una actualización.

Dos destinos con dos reglas:

- El informe del ciclo (privado) lleva el resumen entero, los motivos por los que una falla no se repitió y dónde
  está el registro de peticiones.
- La tabla (`tabla`) es lo único que puede salir a un sitio público, como el resumen del job: solo nombres de servidor
  con forma de nombre de host y números. Los registros son archivos de una carpeta temporal y no se copian a ciegas:
  lo que no tiene la forma esperada se descarta y se cuenta.

Uso, para el resumen del job: python -m plataforma_datos.orquestacion.resumen_del_ritmo CARPETA [DESDE]
(imprime la tabla del informe más reciente que haya bajo CARPETA; nada, si no hay ninguno con ritmo o si es anterior
a DESDE, en segundos Unix: el informe de un ciclo anterior, restaurado con la base, no es el de este job).
"""

import importlib
import json
import math
import re
import sys
import tempfile
from contextlib import suppress
from contextvars import ContextVar
from datetime import datetime
from pathlib import Path
from typing import NamedTuple

from plataforma_datos.comun import ritmo_adaptativo
from plataforma_datos.comun.entrada_salida import escribir_bytes_entero

MAX_SERVIDORES = 200
MAX_RETRY_AFTER = 20  # los Retry-After de un servidor que se listan; el recuento de protestas va aparte
MAX_NUMERO = 10**9
SUFIJO_DE_PETICIONES = ".peticiones.jsonl"
PREFIJO_DE_LA_CARPETA_PROPIA = "faro-peticiones-"
MAX_INFORME_BYTES = 64 * 1024 * 1024  # un informe JSON mayor no se lee para la tabla
_SERVIDOR = re.compile(r"(?=.{1,253}\Z)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*")
_CODIGO = re.compile(r"[1-5][0-9]{2}|" + re.escape(ritmo_adaptativo.SIN_RESPUESTA))
_MOTIVO = re.compile(r"[a-z]+(?:-[a-z]+){0,5}")
_NOMBRE_DE_INFORME = re.compile(r"\d{4}-\d{2}-\d{2}-\d{4}(?:\d{2})?\.json")
_ENTEROS = ("peticiones", "reintentos", "esperas", "protestas")
_REALES = ("segundos_esperados", "escalon_minimo_s", "escalon_final_s")
_BOOLEANOS = ("rendido", "aplazado")
_CLAVES_DE_PETICIONES = ("lineas", "bytes", "descartadas")


class RitmoDelCiclo(NamedTuple):
    """El resumen saneado por servidor, el recuento del registro de peticiones, su archivo y lo que no se pudo leer."""

    servidores: dict[str, dict[str, object]]
    peticiones: dict[str, object] | None = None
    archivo: Path | None = None
    avisos: tuple[str, ...] = ()


_pendiente: ContextVar[RitmoDelCiclo | None] = ContextVar("ritmo_del_ciclo", default=None)


def _entero(valor: object) -> int | None:
    return valor if type(valor) is int and 0 <= valor <= MAX_NUMERO else None


def _real(valor: object) -> float | None:
    if type(valor) not in (int, float) or not math.isfinite(valor) or not 0 <= valor <= MAX_NUMERO:
        return None
    return round(float(valor), 3)


def _recuentos(valor: object, clave: re.Pattern[str]) -> dict[str, int]:
    if not isinstance(valor, dict):
        return {}
    return {
        nombre: cuenta
        for nombre, cuenta in sorted(valor.items(), key=lambda par: str(par[0]))
        if isinstance(nombre, str) and clave.fullmatch(nombre) and _entero(cuenta) is not None
    }


def _servidor_saneado(datos: object) -> dict[str, object] | None:
    """Conserva de un servidor solo los campos conocidos con su tipo; sin `peticiones` válidas, no es un registro.

    Returns:
        Sus campos saneados, o None si no tiene la forma de un registro.
    """
    if not isinstance(datos, dict) or _entero(datos.get("peticiones")) is None:
        return None
    limpio: dict[str, object] = {"codigos": _recuentos(datos.get("codigos"), _CODIGO)}
    for nombre, lector in (*((n, _entero) for n in _ENTEROS), *((n, _real) for n in _REALES)):
        if (valor := lector(datos.get(nombre))) is not None:
            limpio[nombre] = valor
    for nombre in _BOOLEANOS:
        if type(datos.get(nombre)) is bool:
            limpio[nombre] = datos[nombre]
    pedidos = datos.get("retry_after_s")
    if isinstance(pedidos, list):
        limpio["retry_after_s"] = [r for r in map(_real, pedidos[:MAX_RETRY_AFTER]) if r is not None]
    limpio["sin_reintento"] = _recuentos(datos.get("sin_reintento"), _MOTIVO)
    return limpio


def sanear(resumen: object) -> tuple[dict[str, dict[str, object]], int]:
    """Deja del resumen por servidor solo nombres de host y números, y cuenta lo que descarta.

    Returns:
        El resumen saneado, por servidor y en orden, y cuántos servidores se han descartado (por su nombre, por su
        forma o por pasar de MAX_SERVIDORES).
    """
    if not isinstance(resumen, dict):
        return {}, 1
    limpio: dict[str, dict[str, object]] = {}
    descartados = 0
    for nombre, datos in sorted(resumen.items(), key=lambda par: str(par[0])):
        saneado = _servidor_saneado(datos) if isinstance(nombre, str) and _SERVIDOR.fullmatch(nombre) else None
        if saneado is None or len(limpio) >= MAX_SERVIDORES:
            descartados += 1
        else:
            limpio[nombre] = saneado
    return limpio, descartados


def _reunir_peticiones(carpeta: Path, destino: Path) -> dict[str, object]:
    """Junta en `destino` las peticiones de todos los procesos (comun/registro_de_peticiones.py).

    Returns:
        Lo que devuelve `reunir`: líneas, bytes, si se cortó y cuántas líneas descartó.
    """
    return importlib.import_module("plataforma_datos.comun.registro_de_peticiones").reunir(carpeta, destino)


def _peticiones_saneadas(recuento: object) -> dict[str, object] | None:
    if not isinstance(recuento, dict) or any(_entero(recuento.get(clave)) is None for clave in _CLAVES_DE_PETICIONES):
        return None
    return {clave: recuento[clave] for clave in _CLAVES_DE_PETICIONES} | {"cortado": recuento.get("cortado") is True}


def _retirar(archivo: Path | None) -> None:
    """Quita el registro de peticiones provisional y su carpeta propia; si ya no están, no pasa nada."""
    if archivo is None:
        return
    archivo.unlink(missing_ok=True)
    if archivo.parent.name.startswith(PREFIJO_DE_LA_CARPETA_PROPIA):
        with suppress(OSError):
            archivo.parent.rmdir()


def _descartar(ritmo: RitmoDelCiclo | None) -> None:
    if ritmo is not None:
        _retirar(ritmo.archivo)


def empezar_descargas() -> None:
    """Olvida lo que quedara de una ronda anterior que no llegó a su informe, con su archivo de peticiones."""
    _descartar(_pendiente.get())
    _pendiente.set(None)


def cerrar_descargas(carpeta: Path) -> None:
    """Resume el ritmo y reúne las peticiones de la carpeta de turnos, que se retira después; nunca lanza un error.

    Lo que no se puede leer queda como aviso en el informe, con el tipo del error y sin su texto (que puede llevar
    rutas): el ciclo sigue igual.
    """
    avisos: list[str] = []
    servidores: dict[str, dict[str, object]] = {}
    try:
        servidores, descartados = sanear(ritmo_adaptativo.resumir_registros(carpeta))
        if descartados:
            avisos.append(f"Se han descartado {descartados} servidores del resumen del ritmo por su forma.")
    except Exception as error:
        avisos.append(f"No se ha podido resumir el ritmo de los servidores ({type(error).__name__}).")
    peticiones, archivo = None, None
    try:
        # En una carpeta propia y privada hasta que el informe, que aún no tiene nombre, se lo lleve consigo.
        archivo = Path(tempfile.mkdtemp(prefix=PREFIJO_DE_LA_CARPETA_PROPIA)) / "peticiones.jsonl"
        peticiones = _peticiones_saneadas(_reunir_peticiones(carpeta, archivo))
        motivo = None if peticiones is not None else "su recuento no tiene la forma esperada"
        if peticiones is not None and not peticiones["lineas"]:
            _retirar(archivo)  # sin peticiones no se deja un archivo vacío junto al informe
            archivo = None
    except Exception as error:
        motivo = type(error).__name__
    if motivo is not None:
        avisos.append(f"No se ha podido reunir el registro de peticiones ({motivo}).")
        _retirar(archivo)
        peticiones, archivo = None, None
    _pendiente.set(RitmoDelCiclo(servidores, peticiones, archivo, tuple(avisos)))


def recoger() -> RitmoDelCiclo | None:
    """Entrega al informe lo anotado al cerrar las descargas y lo olvida.

    Returns:
        El ritmo del ciclo, o None si esta actualización no ha cerrado ninguna ronda de descargas.
    """
    ritmo = _pendiente.get()
    _pendiente.set(None)
    return ritmo


def adjuntar(ritmo: RitmoDelCiclo, base: Path) -> str | None:
    """Lleva el registro de peticiones junto al informe, con su mismo nombre y otro sufijo.

    Returns:
        El nombre del archivo junto al informe, o None si no hay registro o no se ha podido mover.
    """
    if ritmo.archivo is None:
        return None
    destino = base.with_name(base.name + SUFIJO_DE_PETICIONES)
    try:
        # Entero o nada y con los permisos de los demás informes, como el Markdown y el JSON a los que acompaña.
        escribir_bytes_entero(destino, ritmo.archivo.read_bytes())
    except OSError:
        return None
    finally:
        _retirar(ritmo.archivo)
    return destino.name


def _cifra(valor: object) -> str:
    return "—" if valor is None else f"{valor:g}" if isinstance(valor, float) else str(valor)


def _si_o_no(valor: object) -> str:
    return "—" if valor is None else "sí" if valor else "no"


def _fila(nombre: str, datos: dict[str, object]) -> str:
    codigos = ", ".join(f"{codigo}×{cuenta}" for codigo, cuenta in datos.get("codigos", {}).items()) or "—"
    pedidos = datos.get("retry_after_s") or []
    protestas = _cifra(datos.get("protestas"))
    if pedidos:
        protestas += f" (Retry-After: {', '.join(_cifra(p) for p in pedidos)} s)"
    celdas = (
        nombre,
        _cifra(datos.get("peticiones")),
        codigos,
        _cifra(datos.get("reintentos")),
        f"{_cifra(datos.get('esperas'))} ({_cifra(datos.get('segundos_esperados'))} s)",
        f"{_cifra(datos.get('escalon_minimo_s'))} → {_cifra(datos.get('escalon_final_s'))}",
        protestas,
        _si_o_no(datos.get("rendido")),
        _si_o_no(datos.get("aplazado")),
    )
    return "| " + " | ".join(celdas) + " |"


def tabla(servidores: object) -> list[str]:
    """La tabla por servidor, lo único que puede ir a un sitio público: nombres de host y números.

    Vuelve a sanear lo que recibe, venga de donde venga.

    Returns:
        Las líneas Markdown de la tabla; ninguna si no hay servidores.
    """
    limpios, _ = sanear(servidores)
    if not limpios:
        return []
    return [
        "| Servidor | Peticiones | Códigos | Reintentos | Esperas (suma) | Escalón mín. → final (s) | Protestas | "
        "Rendido | Aplazado |",
        "| --- | ---: | --- | ---: | --- | --- | --- | --- | --- |",
        *(_fila(nombre, datos) for nombre, datos in limpios.items()),
    ]


def seccion(ritmo: RitmoDelCiclo, archivo: str | None) -> list[str]:
    """La sección del informe privado: la tabla, los motivos sin reintento y dónde está el registro de peticiones.

    Returns:
        Las líneas Markdown de la sección.
    """
    lineas = ["## Ritmo con cada servidor", ""]
    lineas += tabla(ritmo.servidores) or ["Ninguna descarga ha dejado registro de su ritmo."]
    motivos = [
        f"- {nombre}: " + ", ".join(f"{motivo}×{cuenta}" for motivo, cuenta in datos["sin_reintento"].items())
        for nombre, datos in ritmo.servidores.items()
        if datos.get("sin_reintento")
    ]
    if motivos:
        lineas += ["", "Fallas que no se repitieron, por motivo:", "", *motivos]
    lineas.append("")
    if ritmo.peticiones is not None and archivo is not None:
        cuenta = ritmo.peticiones
        lineas.append(
            f"Registro de peticiones, una línea por intento: `{archivo}` ({cuenta['lineas']} líneas, "
            f"{cuenta['bytes']} bytes). Es privado: lleva rutas, fuente y paso."
        )
        if cuenta["cortado"]:
            lineas.append("**Aviso: el registro de peticiones llegó a su tope y está cortado.**")
        if cuenta["descartadas"]:
            lineas.append(f"**Aviso: {cuenta['descartadas']} líneas del registro no tenían la forma esperada.**")
    else:
        lineas.append("Este informe no tiene registro de peticiones.")
    lineas += [f"**Aviso: {aviso}**" for aviso in ritmo.avisos]
    return lineas


def datos(ritmo: RitmoDelCiclo, archivo: str | None) -> dict[str, object]:
    """Lo mismo para el JSON del informe, con el resumen entero.

    Returns:
        {servidores, peticiones (con su archivo) o None, avisos}.
    """
    peticiones = None if ritmo.peticiones is None or archivo is None else {"archivo": archivo, **ritmo.peticiones}
    return {"servidores": ritmo.servidores, "peticiones": peticiones, "avisos": list(ritmo.avisos)}


def tabla_del_ultimo_informe(carpeta: Path, desde: float | None = None) -> list[str]:
    """Busca bajo una carpeta el informe JSON más reciente y da la tabla de su ritmo, saneada de nuevo.

    Args:
        carpeta: Donde buscar, con sus subcarpetas.
        desde: Segundos Unix; un informe anterior no se usa. None, cualquiera.

    Returns:
        Las líneas de la tabla con su título; ninguna si no hay informe legible, reciente y con ritmo.
    """
    informes = sorted(
        (ruta for ruta in carpeta.rglob("*.json") if _NOMBRE_DE_INFORME.fullmatch(ruta.name) and ruta.is_file()),
        key=lambda ruta: ruta.name,
    )
    if not informes:
        return []
    try:
        if informes[-1].stat().st_size > MAX_INFORME_BYTES:
            return []
        informe = json.loads(informes[-1].read_bytes())
        ritmo = informe.get("ritmo")
        if desde is not None and datetime.fromisoformat(informe["utc"]).timestamp() < desde:
            return []
    except (OSError, ValueError, AttributeError, KeyError, TypeError):
        return []
    lineas = tabla(ritmo.get("servidores")) if isinstance(ritmo, dict) else []
    return ["### Ritmo con cada servidor en este ciclo", "", *lineas] if lineas else []


def principal(argumentos: list[str]) -> int:
    """Imprime la tabla para el resumen del job; ante cualquier duda no imprime nada y nunca hace fallar el paso.

    Returns:
        Siempre 0.
    """
    try:
        desde = float(argumentos[1]) if len(argumentos) > 1 and argumentos[1].strip() else None
        lineas = tabla_del_ultimo_informe(Path(argumentos[0]), desde)
    except (IndexError, ValueError, OSError):
        lineas = []
    if lineas:
        print("\n".join(lineas))
    return 0


if __name__ == "__main__":
    raise SystemExit(principal(sys.argv[1:]))
