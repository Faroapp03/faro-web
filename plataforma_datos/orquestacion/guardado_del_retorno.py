"""Lo que el punto de retorno guarda de la composición en el almacén privado y cómo lo valida al bajarlo.

El control (`retorno/v2/catalogos/<identidad-del-almacén-de-partida>.json`) dice la base, el código, la reserva, el
trabajo y la fecha del primer guardado de sus tramos. El control enlaza la tabla, la tabla enlaza el inventario de
cada tramo conservado y el inventario recoge los archivos por su huella. Lo usa `punto_de_retorno`.

Todo lo que se baja es contenido de fuera del trabajo y se valida antes de usarlo: cada blob, por su huella y su
tamaño; el control, por su forma y su fecha; cada fila, por la forma de la tabla; y cada inventario, por sus tipos,
sus topes de número y de bytes y sus rutas, con el mismo validador de las generaciones
(`archivos_de_generacion._ruta`): relativas, canónicas, sin `..`, sin raíz y sin nombres de secretos. Un resultado
solo se recupera en una carpeta nueva y debe quedar con los archivos de su inventario, ni uno más, y con la identidad
que anotó su fila. Cualquier fallo sale como `ValueError` u `OSError`: quien retoma lo descarta entero.
"""

from __future__ import annotations

import hashlib
import json
import tempfile
from datetime import datetime, timedelta
from pathlib import Path, PurePosixPath
from typing import TYPE_CHECKING, Any

from plataforma_datos.cursos import tramos_de_composicion
from plataforma_datos.orquestacion.archivos_de_generacion import MAX_ARCHIVO_BYTES, MAX_ARCHIVOS, _arbol, _propio, _ruta
from plataforma_datos.orquestacion.bloques_almacen import guardar_archivos, recuperar_archivos
from plataforma_datos.orquestacion.controles_confirmados import MAX_CONTROL_BYTES, escribir_confirmado
from plataforma_datos.orquestacion.generacion_operativa import MAX_TOTAL_BYTES, _registros

if TYPE_CHECKING:
    from collections.abc import Callable

    from plataforma_datos.orquestacion.almacen_trabajos import AlmacenTrabajos

VERSION = 1
VERSION_CONTROL = 2
MAX_TABLA_BYTES = 4 * 1024 * 1024
MAX_INVENTARIO_BYTES = 64 * 1024 * 1024
MINIMO_PARA_AGRUPAR = 16
INTENTOS_CAS = 3
# Días que valen los tramos guardados desde su primer guardado, como las entradas de las fuentes: un catálogo retomado
# lleva el corte del ciclo que lo aplicó, y pasada una semana ya no se retoma.
DIAS_DE_VIGENCIA = 7
CAMPOS_DEL_CONTROL = frozenset({"version", "base", "codigo", "runId", "guardadoEn", "tabla"})
CAMPOS_DEL_ARCHIVO = frozenset({"ruta", "bytes", "sha256"})
# Dónde recuerda la carpeta de tramos de un trabajo lo ya subido y la fecha del primer guardado de sus tramos.
SUBIDOS = "subidos.json"
PRIMER_GUARDADO = "primer-guardado.json"


def huella(contenido: bytes) -> str:
    """El SHA-256 hexadecimal de unos bytes.

    Returns:
        La huella.
    """
    return hashlib.sha256(contenido).hexdigest()


def canonico(valor: object) -> bytes:
    """El JSON canónico de un valor, que es lo que se firma y se guarda.

    Returns:
        Sus bytes, con las claves ordenadas y sin espacios.
    """
    return json.dumps(valor, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def _exigir(condicion: object, mensaje: str) -> None:
    if not condicion:
        raise ValueError(mensaje)


def clave_del_control(base: str, *, version: int = VERSION_CONTROL) -> str:
    """La clave del control de los tramos guardados para un almacén de partida.

    Returns:
        La clave, que el transporte S3 admite con escritura condicionada.
    """
    return f"retorno/v{version}/catalogos/{base}.json"


def instante(fecha: object) -> datetime:
    """Lee una fecha del control: un instante UTC con sufijo Z.

    Returns:
        El instante, con su zona.

    Raises:
        ValueError: Si no es una fecha UTC con esa forma.
    """
    _exigir(isinstance(fecha, str) and fecha.endswith("Z"), "Fecha del punto de retorno fuera de su forma")
    return datetime.fromisoformat(fecha.removesuffix("Z") + "+00:00")


def caducado(control: dict[str, Any], ahora: datetime) -> bool:
    """Dice si los tramos de un control ya no se retoman por su antigüedad.

    Returns:
        Verdadero si su primer guardado es posterior a `ahora` o de hace más de `DIAS_DE_VIGENCIA` días.
    """
    guardado = instante(control["guardadoEn"])
    return guardado > ahora or ahora - guardado > timedelta(days=DIAS_DE_VIGENCIA)


def guardar_blob(contenido: bytes, almacen: AlmacenTrabajos) -> dict[str, Any]:
    """Guarda unos bytes por su huella.

    Returns:
        Su vínculo: la huella y el tamaño.
    """
    sha256 = huella(contenido)
    with tempfile.TemporaryDirectory(prefix=".punto-de-retorno-") as nombre:
        archivo = Path(nombre) / "blob"
        archivo.write_bytes(contenido)
        almacen.guardar(f"blobs/{sha256}", archivo, sha256, len(contenido))
    return {"sha256": sha256, "bytes": len(contenido)}


def leer_blob(vinculo: object, maximo: int, almacen: AlmacenTrabajos) -> Any:  # noqa: ANN401 - JSON validado por quien lo usa.
    """Baja el JSON de un vínculo y lo devuelve solo si conserva su huella y su tamaño.

    Returns:
        El documento.

    Raises:
        ValueError: Si el vínculo no tiene su forma, excede su cota o el blob está alterado.
    """
    _exigir(isinstance(vinculo, dict) and vinculo.keys() == {"sha256", "bytes"}, "Vínculo fuera de su forma")
    sha256, tamano = vinculo["sha256"], vinculo["bytes"]
    acotado = type(tamano) is int and 0 < tamano <= maximo
    _exigir(tramos_de_composicion._es_sha(sha256) and acotado, "Vínculo del punto de retorno fuera de su cota")
    with tempfile.TemporaryDirectory(prefix=".punto-de-retorno-") as nombre:
        archivo = Path(nombre) / "blob"
        almacen.recuperar(f"blobs/{sha256}", archivo, sha256, tamano)
        contenido = archivo.read_bytes()
    _exigir(len(contenido) == tamano and huella(contenido) == sha256, "Blob del punto de retorno alterado")
    return json.loads(contenido)


def _validar_control(control: object, base: str, version: int) -> dict[str, Any]:
    campos = CAMPOS_DEL_CONTROL | {"revisionReserva"} if version == VERSION_CONTROL else CAMPOS_DEL_CONTROL
    if not isinstance(control, dict):
        raise ValueError("Control del punto de retorno fuera de su forma")
    _exigir(
        control.keys() == campos and control["version"] == version and control["base"] == base,
        "Control del punto de retorno fuera de su forma",
    )
    if version == VERSION_CONTROL:
        revision = control["revisionReserva"]
        _exigir(type(revision) is int and 0 < revision <= 2**53 - 1, "Reserva del punto de retorno inválida")
    instante(control["guardadoEn"])
    return control


def control_vigente(base: str, almacen: AlmacenTrabajos) -> dict[str, Any] | None:
    """Lee el control con reserva y solo prueba el anterior si no existe el primero.

    Returns:
        El control válido más reciente según el formato, o None si no hay ninguno.
    """
    for version in (VERSION_CONTROL, VERSION):
        lectura = almacen.leer_control(clave_del_control(base, version=version), MAX_CONTROL_BYTES)
        if lectura is not None:
            return _validar_control(json.loads(lectura[0]), base, version)
    return None


def avanzar_control(
    base: str, control: dict[str, Any], almacen: AlmacenTrabajos, *, etag_inicial: str | None = None
) -> bool:
    """Avanza el control del mismo trabajo o de una reserva posterior mediante CAS.

    Returns:
        Verdadero si el control se confirmó. Falso si otra reserva o guardado posterior ya lo sustituyó.

    Raises:
        OSError: Si tras varios intentos no queda confirmado.
        ValueError: Si el control o la identidad de la reserva no son coherentes.
    """
    control = _validar_control(control, base, VERSION_CONTROL)
    clave = clave_del_control(base)
    contenido = canonico(control)
    for _ in range(INTENTOS_CAS):
        lectura = almacen.leer_control(clave, MAX_CONTROL_BYTES)
        if lectura is not None:
            previo = _validar_control(json.loads(lectura[0]), base, VERSION_CONTROL)
            if previo["revisionReserva"] > control["revisionReserva"]:
                return False
            if previo["revisionReserva"] == control["revisionReserva"]:
                _exigir(
                    (previo["runId"], previo["codigo"]) == (control["runId"], control["codigo"]),
                    "La reserva del punto de retorno identifica otro trabajo",
                )
                if previo == control:
                    return True
                # El escritor debe partir de lo observado antes de construir y subir su tabla.
                # Una CAS perdida no autoriza a retroceder otro guardado del mismo trabajo.
                if lectura[1] != etag_inicial:
                    return False
        try:
            escribir_confirmado(clave, contenido, None if lectura is None else lectura[1], almacen)
        except (OSError, ValueError):
            continue
        return True
    raise OSError("No se pudo confirmar el control del punto de retorno")


def archivos_del_inventario(documento: object) -> list[dict[str, Any]]:
    """Valida el inventario bajado de un resultado antes de recuperar nada con él: sus rutas las dicta el almacén.

    Returns:
        Sus archivos: cada uno con su ruta relativa y canónica, su huella y su tamaño, sin rutas repetidas ni una
        dentro de otra, y dentro de los topes de número y de bytes.

    Raises:
        ValueError: Si el documento, una entrada o el conjunto no tienen esa forma.
    """
    forma = isinstance(documento, dict) and documento.keys() == {"version", "archivos"}
    _exigir(forma and documento["version"] == VERSION, "Inventario del punto de retorno fuera de su forma")
    archivos = documento["archivos"]
    _exigir(type(archivos) is list and 0 < len(archivos) <= MAX_ARCHIVOS, "Inventario fuera de su tope de archivos")
    rutas: set[str] = set()
    total = 0
    for archivo in archivos:
        _exigir(isinstance(archivo, dict) and archivo.keys() == CAMPOS_DEL_ARCHIVO, "Archivo fuera de su forma")
        ruta, tamano = _ruta(archivo["ruta"]), archivo["bytes"]
        _exigir(type(tamano) is int and 0 <= tamano <= MAX_ARCHIVO_BYTES, "Archivo fuera de su tope de bytes")
        _exigir(tramos_de_composicion._es_sha(archivo["sha256"]) and ruta not in rutas, "Archivo sin huella o repetido")
        rutas.add(ruta)
        total += tamano
    _exigir(total <= MAX_TOTAL_BYTES, "Inventario fuera de su tope de bytes")
    dentro_de_otra = any(padre.as_posix() in rutas for ruta in rutas for padre in PurePosixPath(ruta).parents)
    _exigir(not dentro_de_otra, "Inventario con una ruta dentro de otra")
    return archivos


def _subir_resultado(catalogo: Path, almacen: AlmacenTrabajos) -> dict[str, Any]:
    """Sube los archivos de un almacén de Cursos por su huella y deja su inventario como blob.

    Returns:
        El vínculo (huella y tamaño) del inventario.
    """
    archivos = _registros(catalogo, {ruta.relative_to(catalogo).as_posix() for ruta in _arbol(catalogo)})
    inventario = canonico({"version": VERSION, "archivos": archivos})
    guardar_archivos(
        catalogo, archivos, f"entradas/{huella(inventario)}.json", almacen, desde_contenidos=MINIMO_PARA_AGRUPAR
    )
    return guardar_blob(inventario, almacen)


def tabla_para_el_almacen(
    carpeta: Path, subidos: dict[str, Any], almacen: AlmacenTrabajos, seguir: Callable[[], None]
) -> list[dict[str, Any]]:
    """Cada fila de la tabla local con el inventario de su resultado, subiéndolo si aún no lo estaba.

    Args:
        carpeta: La carpeta de tramos del trabajo.
        subidos: Los inventarios ya subidos por la identidad de su resultado; se completa aquí.
        almacen: El almacén privado.
        seguir: Se llama antes de subir cada resultado; lanza un error si el guardado debe abandonarse.

    Returns:
        Las filas, sin el nombre local de su carpeta; solo llevan inventario las que conservan su resultado en disco.
    """
    filas = []
    for fila in tramos_de_composicion.leer_tabla(carpeta):
        inventario = None
        catalogo = carpeta / fila["carpeta"] if fila["carpeta"] is not None else None
        if catalogo is not None and catalogo.is_dir() and tramos_de_composicion.identidad(catalogo) == fila["hasta"]:
            seguir()
            inventario = subidos.get(fila["hasta"]) or _subir_resultado(catalogo, almacen)
            subidos[fila["hasta"]] = inventario
        filas.append({**{c: v for c, v in fila.items() if c != "carpeta"}, "inventario": inventario})
    return filas


def _recuperar_resultado(destino: Path, inventario: object, almacen: AlmacenTrabajos) -> None:
    """Recupera en una carpeta nueva los archivos de un inventario ya validado y comprueba que son esos y solo esos.

    Raises:
        ValueError: Si el destino ya existe o lo recuperado no es lo inventariado.
    """
    archivos = archivos_del_inventario(leer_blob(inventario, MAX_INVENTARIO_BYTES, almacen))
    _exigir(not destino.exists() and not destino.is_symlink(), "El resultado de un tramo se recupera en carpeta nueva")
    marcador = f"entradas/{inventario['sha256']}.json"
    recuperar_archivos(destino, archivos, marcador, almacen, desde_contenidos=MINIMO_PARA_AGRUPAR)
    recuperados = {ruta.relative_to(destino).as_posix() for ruta in _arbol(destino)}
    _exigir(recuperados == {archivo["ruta"] for archivo in archivos}, "Resultado distinto de su inventario")


def bajar_tramos(control: dict[str, Any], carpeta: Path, almacen: AlmacenTrabajos) -> list[dict[str, Any]]:
    """Baja la tabla guardada y el resultado de cada fila que lo conserva, cotejando cada archivo con su huella.

    Returns:
        Las filas con la forma de la tabla local, con el nombre de la carpeta de su resultado.

    Raises:
        ValueError: Si una fila o un inventario no tienen su forma o un resultado no es el que dice su fila.
    """
    _propio(carpeta, directorio=True)
    documento = leer_blob(control["tabla"], MAX_TABLA_BYTES, almacen)
    filas, subidos = [], {}
    for numero, guardada in enumerate(documento["tramos"][: tramos_de_composicion.MAX_TRAMOS], start=1):
        inventario = guardada["inventario"]
        cambia = guardada["hasta"] != guardada["desde"]
        fila = {c: v for c, v in guardada.items() if c != "inventario"} | {
            "carpeta": f"tramo{numero:04d}" if cambia else None
        }
        _exigir(tramos_de_composicion.es_fila(fila), "Fila del punto de retorno fuera de su forma")
        if cambia and inventario is not None:
            _recuperar_resultado(carpeta / fila["carpeta"], inventario, almacen)
            identidad = tramos_de_composicion.identidad(carpeta / fila["carpeta"])
            _exigir(identidad == fila["hasta"], "Resultado de un tramo distinto del anotado")
            subidos[fila["hasta"]] = inventario
        filas.append(fila)
    (carpeta / SUBIDOS).write_bytes(canonico(subidos))
    (carpeta / PRIMER_GUARDADO).write_bytes(canonico({"guardadoEn": control["guardadoEn"]}))
    return filas
