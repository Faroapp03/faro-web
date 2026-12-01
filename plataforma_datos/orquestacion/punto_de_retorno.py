"""El punto de retorno del ciclo: lo que un trabajo deja en el almacén privado y el siguiente retoma sin pedirlo.

Un ciclo que falla o se corta no conserva su generación, y el siguiente empezaba de cero. Aquí el supervisor hace dos
cosas, en cualquier ciclo (programado, a demanda o reintento) y con las fuentes en serie o en paralelo:

- Al empezar, retoma lo que sigue siendo válido. De las fuentes, salvo en una acción forzada (`ACCIONES_FORZADAS`),
  que las lee todas sin esperar su cadencia, el lote sellado antes del paquete por otro trabajo
  sobre la misma base operativa (`lotes_de_entradas`), de hoy o de los días anteriores: una entrada se reutiliza si su
  lector no ha cambiado y si su consulta sigue dentro de la cadencia de la fuente, y entra con su fecha y su
  observación originales (`reanudacion_de_entradas.aplicar_entrada`); el ciclo no registra otra consulta por ella. De
  la composición de Cursos, la tabla de tramos ya aplicados sobre el mismo almacén de partida y con el mismo código de
  composición (`cursos.tramos_de_composicion`), con el resultado del último tramo de cada fuente, si su primer
  guardado no tiene más de una semana (`guardado_del_retorno`).
- Mientras el motor compone y otra vez al salir de él, también si falló o se cortó por su plazo, guarda los tramos de
  la composición: la tabla, y los archivos del resultado de cada fuente por su huella (`blobs/<sha>` y un inventario),
  bajo un control que avanza con escritura condicionada. Un job cancelado conserva lo guardado hasta ese momento.
  Si el paquete se publicó o la composición no cambió el catálogo, al salir no espera ni guarda nada.

Lo que no es compatible se descarta con un motivo cerrado (`MOTIVOS`) y el ciclo sigue su camino normal; nada de esto
detiene un ciclo. Tampoco cambia qué datos entran en su resultado, con un matiz: un tramo retomado conserva el corte
del ciclo que lo aplicó, así que el catálogo lleva ese corte en lo retomado y el del ciclo en lo que aplica él. El
diario dice qué se retomó, qué se descartó, qué se usó y qué se repitió.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import threading
import time
from contextlib import contextmanager, suppress
from contextvars import copy_context
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import TYPE_CHECKING, Any

from plataforma_datos.cursos import almacen_catalogo, tramos_de_composicion
from plataforma_datos.orquestacion import diario_mantenimiento as diario
from plataforma_datos.orquestacion import reanudacion_de_entradas
from plataforma_datos.orquestacion.guardado_del_retorno import (
    MAX_CONTROL_BYTES,
    PRIMER_GUARDADO,
    SUBIDOS,
    VERSION_CONTROL,
    avanzar_control,
    bajar_tramos,
    caducado,
    control_vigente,
    guardar_blob,
    instante,
    tabla_para_el_almacen,
)
from plataforma_datos.orquestacion.guardado_del_retorno import canonico as _bytes
from plataforma_datos.orquestacion.guardado_del_retorno import clave_del_control as clave_del_control
from plataforma_datos.orquestacion.guardado_del_retorno import huella as _sha
from plataforma_datos.orquestacion.hora_limite_del_motor import VARIABLE as HORA_LIMITE

if TYPE_CHECKING:
    from collections.abc import Iterator

    from plataforma_datos.orquestacion.almacen_trabajos import AlmacenTrabajos
    from plataforma_datos.orquestacion.ejecutor_operativo import ConfiguracionEjecutorOperativo

FASE = "punto-de-retorno"
VERSION = 1
CARPETA_DE_TRAMOS = "tramos-de-composicion"
# Días en que se busca un lote de entradas de la misma base: hoy y la semana anterior. Cada día es una lectura de
# control, con la pausa de dos segundos del almacén (`comun.red.turno_por_dominio`), antes de lanzar el motor en todos
# los ciclos; una base que lleva más de una semana sin avanzar ya no gana nada que justifique más lecturas.
DIAS_DE_BUSQUEDA = 8
# Lotes que se bajan como mucho, del más reciente al más antiguo: cada uno trae enteras sus fuentes.
MAX_LOTES = 4
# Lo que puede tardar el guardado al salir del motor: lo mismo que una subida del almacén (`almacen_s3.PLAZO_SUBIDA_S`).
# Sale de los minutos que el job reserva tras el motor para exportar y subir, que un ciclo sin paquete no gasta.
PLAZO_DE_GUARDAR_S = 300
# Lo que puede tardar la recuperación entera antes del motor. Bajar cuatro lotes y el resultado de cada fuente son
# decenas de peticiones con su pausa; si el almacén no responde en este tiempo, el ciclo sigue su camino normal.
PLAZO_DE_RETOMAR_S = 20 * 60
# Una recuperación que tarda al menos esto cuenta contra el plazo del motor aunque al final no retome nada.
RETOMAR_CUENTA_DESDE_S = 60
# Cada cuánto mira el supervisor, mientras corre el motor, si la composición ha dejado un tramo nuevo que guardar.
PAUSA_DE_VIGILANCIA_S = 15
# Por qué no se retoma algo de lo guardado. La lista es cerrada: es lo que llega al diario.
SIN_PUNTO = "sin-punto-guardado"
CODIGO_DISTINTO = "codigo-distinto"
ENTRADAS_CADUCADAS = "entradas-caducadas"
MISMA_RESERVA = "misma-reserva"
NO_VERIFICABLE = "no-verificable"
# El paquete se publicó en el candidato: el almacén de partida ya no es la base del siguiente ciclo.
PAQUETE_PUBLICADO = "paquete-publicado"
# Los tramos guardados tienen más días de los que valen (`guardado_del_retorno.DIAS_DE_VIGENCIA`).
CADUCADO = "caducado"
# La acción lee sus fuentes sin esperar su cadencia: no reutiliza la consulta de otro trabajo.
ACCION_FORZADA = "accion-forzada"
# El motor terminó mientras la vigilancia guardaba: ese guardado se abandona antes de su siguiente petición.
MOTOR_TERMINADO = "motor-terminado"
MOTIVOS = (
    SIN_PUNTO,
    CODIGO_DISTINTO,
    ENTRADAS_CADUCADAS,
    MISMA_RESERVA,
    NO_VERIFICABLE,
    PAQUETE_PUBLICADO,
    CADUCADO,
    ACCION_FORZADA,
    MOTOR_TERMINADO,
)
# Las acciones que leen sus fuentes sin esperar su cadencia (`candidato.opciones_de_la_accion`): no retoman entradas
# de fuentes; los tramos de la composición sí, porque no cambian qué datos se leen.
ACCIONES_FORZADAS = ("actualizar-datos", "actualizar-cursos")
# El código del que depende el resultado de un tramo de la composición: Cursos, lo común y los contratos, con la
# admisión y la sustitución que usan, y las versiones de Python y de sus dependencias con que se ejecuta. Un cambio
# fuera de aquí (el supervisor, otra fuente) no invalida los tramos.
_CODIGO_DE_COMPOSICION = ("plataforma_datos/cursos/", "plataforma_datos/comun/", "plataforma_datos/contratos/")
_INFRA_DE_COMPOSICION = frozenset(
    {
        "plataforma_datos/orquestacion/admision.py",
        "plataforma_datos/orquestacion/sustitucion.py",
        "config/dependencias-python.lock.json",
        ".python-version",
    }
)


def codigo_de_la_composicion(configuracion: ConfiguracionEjecutorOperativo) -> str:
    """Firma el código del commit autorizado del que depende el resultado de un tramo.

    Returns:
        La huella de las rutas y los objetos de Git de ese código, sin pruebas ni documentación.

    Raises:
        ValueError: Si el árbol no contiene ese código.
    """
    arbol = subprocess.check_output(
        ["git", "-C", configuracion.checkout, "ls-tree", "-rz", configuracion.revision_codigo],
        env={"PATH": os.defpath, "GIT_NO_REPLACE_OBJECTS": "1", "GIT_NO_LAZY_FETCH": "1"},
        timeout=30,
    )
    propias = {}
    for fila in arbol.split(b"\0"):
        firma, _, ruta = fila.decode().partition("\t")
        partes = ruta.split("/")
        if "pruebas" in partes or "docs" in partes or ruta.endswith(".md"):
            continue
        if ruta.startswith(_CODIGO_DE_COMPOSICION) or ruta in _INFRA_DE_COMPOSICION:
            propias[ruta] = firma
    if not propias:
        raise ValueError("No se puede identificar el código de la composición")
    return _sha(_bytes(propias))


def _almacen_de_partida(directorio: Path) -> str | None:
    catalogo = directorio / "candidato" / almacen_catalogo.RUTA
    try:
        return tramos_de_composicion.identidad(catalogo)
    except OSError:
        return None


# ---------------------------------------------------------------------------------------------------------------------
# Entradas de las fuentes
# ---------------------------------------------------------------------------------------------------------------------


def entrada_vigente(fuente: str, observado_en: str, ahora: datetime) -> bool:
    """Dice si una consulta ya hecha sigue dentro de la cadencia de su fuente.

    Es la misma cuenta del planificador (`planificacion_de_comprobaciones.planificar`): días del calendario UTC desde
    la consulta frente al intervalo de cada conjunto que la fuente descarga. Una fuente sin conjuntos de descarga solo
    vale el mismo día.

    Returns:
        Verdadero si ninguno de sus conjuntos tendría que consultarse otra vez hoy.
    """
    from plataforma_datos.orquestacion.planificacion_de_comprobaciones import CONJUNTOS

    observada = datetime.fromisoformat(observado_en.replace("Z", "+00:00"))
    if observada > ahora:
        return False
    dias = (ahora.date() - observada.date()).days
    intervalos = [
        c.intervalo_dias for c in CONJUNTOS if c.fuente == fuente and c.operacion == "descargar" and c.intervalo_dias
    ]
    return dias < min(intervalos, default=1)


def _lotes_de_la_base(
    configuracion: ConfiguracionEjecutorOperativo, base: dict[str, str], hoy: date, almacen: AlmacenTrabajos
) -> Iterator[Any]:
    """Los lotes sellados por otros trabajos sobre esta base, del más reciente al más antiguo.

    Yields:
        La identidad de cada lote que no es de esta misma reserva.
    """
    from plataforma_datos.orquestacion.lotes_de_entradas import leer_ultimo_lote

    encontrados = 0
    for atras in range(DIAS_DE_BUSQUEDA):
        dia = (hoy - timedelta(days=atras)).isoformat()
        if encontrados == MAX_LOTES:
            break
        identidad = leer_ultimo_lote(base["revisionCodigo"], base["sha256Manifiesto"], dia, almacen=almacen)
        if identidad is None:
            continue
        encontrados += 1
        if (
            identidad.run_id == configuracion.run_id
            or identidad.solicitud_id == configuracion.solicitud_id
            or identidad.revision_reserva >= configuracion.revision_reserva
        ):
            diario.anotar(FASE, "descartado", parte="entradas", motivo=MISMA_RESERVA)
            continue
        yield identidad


def _elegir_entradas(
    configuracion: ConfiguracionEjecutorOperativo, directorio: Path, base: dict[str, str], almacen: AlmacenTrabajos
) -> tuple[dict[str, dict[str, Any]], dict[str, str], dict[str, str]]:
    """Recupera los lotes de la base y elige, de cada fuente, su entrada más reciente que siga siendo compatible.

    Returns:
        Las entradas elegidas (su contenido queda en `contenido` del plan), el motivo de cada fuente descartada y los
        lectores del commit.
    """
    from plataforma_datos.orquestacion.entradas_por_fuente import _rutas
    from plataforma_datos.orquestacion.lotes_de_entradas import recuperar_lote

    plan = directorio / reanudacion_de_entradas.CARPETA
    ahora = datetime.now(UTC)
    lectores = reanudacion_de_entradas._codigo_de_lectores(configuracion)
    elegidas: dict[str, dict[str, Any]] = {}
    descartadas: dict[str, str] = {}
    for numero, identidad in enumerate(_lotes_de_la_base(configuracion, base, ahora.date(), almacen)):
        lote = plan / f"lote-{numero}"
        invalidas: dict[str, str] = {}
        entradas = (
            recuperar_lote(
                identidad,
                lote,
                almacen=almacen,
                base_sellada=directorio / "generacion-base",
                omitir_invalidas=invalidas,
            )
            or {}
        )
        for fuente in invalidas:
            descartadas.setdefault(fuente, NO_VERIFICABLE)
        for fuente, entrada in entradas.items():
            if fuente in elegidas:
                continue
            if entrada["lectorSha256"] != lectores.get(fuente):
                descartadas.setdefault(fuente, CODIGO_DISTINTO)
            elif not entrada_vigente(fuente, entrada["observadoEn"], ahora):
                descartadas.setdefault(fuente, ENTRADAS_CADUCADAS)
            else:
                elegidas[fuente] = entrada
                for ruta in _rutas(fuente):
                    if (lote / ruta).is_dir():
                        (plan / "contenido" / ruta).parent.mkdir(parents=True, exist_ok=True)
                        shutil.move(lote / ruta, plan / "contenido" / ruta)
        shutil.rmtree(lote, ignore_errors=True)
    return elegidas, {f: m for f, m in descartadas.items() if f not in elegidas}, lectores


def recuperar_entradas(
    configuracion: ConfiguracionEjecutorOperativo, directorio: Path, referencia: dict, almacen: AlmacenTrabajos
) -> bool:
    """Deja preparado el plan de entradas admitidas por otros trabajos que este ciclo puede reutilizar.

    El plan tiene la misma forma que el de la reanudación pedida a mano (`reanudacion_de_entradas.preparar_si_pedida`)
    y lo aplica el mismo código del motor. Si no hay nada compatible o el almacén no devuelve un lote verificable, no
    queda plan y el ciclo descarga como siempre.

    Returns:
        Verdadero si quedó al menos una entrada por reutilizar.
    """
    plan = directorio / reanudacion_de_entradas.CARPETA
    try:
        plan.mkdir(mode=0o700)
        base = referencia["baseOperativa"]
        elegidas, descartadas, lectores = _elegir_entradas(configuracion, directorio, base, almacen)
        for fuente, entrada in elegidas.items():
            (plan / fuente).mkdir()
            reanudacion_de_entradas._escribir(plan / fuente / "entrada.json", entrada)
        if elegidas:
            reanudacion_de_entradas._escribir(plan / "lectores.json", lectores)
    except Exception as error:
        # Sea cual sea el fallo, un lote que no se puede leer o verificar no se usa: el ciclo sigue su camino normal
        # y lo dice, con la clase del error.
        shutil.rmtree(plan, ignore_errors=True)
        diario.anotar(FASE, "descartado", parte="entradas", motivo=NO_VERIFICABLE, clase=type(error).__name__)
        return False
    if not elegidas:
        shutil.rmtree(plan, ignore_errors=True)
        motivo = min(set(descartadas.values()), default=SIN_PUNTO)
        estado = "ausente" if motivo == SIN_PUNTO else "descartado"
        diario.anotar(FASE, estado, parte="entradas", motivo=motivo, descartadas=descartadas)
        return False
    fechas = {fuente: entrada["observadoEn"] for fuente, entrada in sorted(elegidas.items())}
    diario.anotar(FASE, "retomado", parte="entradas", fuentes=fechas, descartadas=descartadas)
    return True


# ---------------------------------------------------------------------------------------------------------------------
# Tramos de la composición
# ---------------------------------------------------------------------------------------------------------------------


class _GuardadoAbandonado(Exception):
    """El motor terminó mientras la vigilancia guardaba: ese guardado no hace ninguna petición más."""


def _primer_guardado(carpeta: Path) -> str:
    """La fecha del primer guardado de los tramos de esta carpeta: la del control retomado o la de este trabajo.

    Un trabajo que retoma tramos y vuelve a guardar no los rejuvenece: su antigüedad se cuenta desde el primero.

    Returns:
        La fecha anotada en la carpeta o, si no hay ninguna legible, la de ahora, UTC con sufijo Z.
    """
    try:
        anotada = json.loads((carpeta / PRIMER_GUARDADO).read_bytes())["guardadoEn"]
        instante(anotada)
    except (OSError, ValueError, KeyError, TypeError):
        return datetime.now(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")
    return anotada


def guardar_tramos(
    configuracion: ConfiguracionEjecutorOperativo,
    directorio: Path,
    base: str | None,
    almacen: AlmacenTrabajos,
    basta: threading.Event | None = None,
) -> None:
    """Guarda en el almacén privado los tramos que la composición dejó aplicados, haya terminado bien o no.

    Nunca lanza un error ni cambia el resultado del ciclo: si no se puede guardar a tiempo, lo anota y el siguiente
    ciclo compondrá desde el último punto que sí se guardó. Si el paquete ya se publicó en el candidato no guarda
    nada: el siguiente ciclo partirá del almacén nuevo, y el camino del ciclo validado no gasta aquí su tiempo.
    Con `basta`, que pasa la vigilancia, el guardado se abandona antes de su siguiente petición cuando el motor
    termina: lo que falte lo decide el guardado de la salida.
    """
    carpeta = directorio / CARPETA_DE_TRAMOS
    if base is None or not tramos_de_composicion.leer_tabla(carpeta):
        return
    if _almacen_de_partida(directorio) != base:
        diario.anotar(FASE, "sin-guardar", parte="composicion", motivo=PAQUETE_PUBLICADO)
        return

    def seguir() -> None:
        if basta is not None and basta.is_set():
            raise _GuardadoAbandonado

    try:
        codigo = codigo_de_la_composicion(configuracion)
        subidos = json.loads((carpeta / SUBIDOS).read_bytes()) if (carpeta / SUBIDOS).is_file() else {}
        fecha = _primer_guardado(carpeta)
        with reanudacion_de_entradas._limitar(almacen, time.monotonic() + PLAZO_DE_GUARDAR_S):
            lectura_inicial = almacen.leer_control(clave_del_control(base), MAX_CONTROL_BYTES)
            etag_inicial = None if lectura_inicial is None else lectura_inicial[1]
            filas = tabla_para_el_almacen(carpeta, subidos, almacen, seguir)
            seguir()
            control = {
                "version": VERSION_CONTROL,
                "base": base,
                "codigo": codigo,
                "runId": configuracion.run_id,
                "revisionReserva": configuracion.revision_reserva,
                "guardadoEn": fecha,
                "tabla": guardar_blob(_bytes({"version": VERSION, "tramos": filas}), almacen),
            }
            seguir()
            if not avanzar_control(base, control, almacen, etag_inicial=etag_inicial):
                diario.anotar(FASE, "sin-guardar", parte="composicion", motivo="guardado-superado")
                return
        # Lo ya subido no se vuelve a subir en el siguiente guardado de este mismo trabajo, ni cambia su fecha.
        (carpeta / SUBIDOS).write_bytes(_bytes(subidos))
        (carpeta / PRIMER_GUARDADO).write_bytes(_bytes({"guardadoEn": fecha}))
    except _GuardadoAbandonado:
        diario.anotar(FASE, "sin-guardar", parte="composicion", motivo=MOTOR_TERMINADO)
        return
    except Exception as error:
        # Guardar no puede cambiar el resultado del ciclo: cualquier fallo se anota, con su clase, y nada más.
        diario.anotar(FASE, "no-guardado", parte="composicion", motivo=NO_VERIFICABLE, clase=type(error).__name__)
        return
    con_resultado = sorted({fila["fuente"] for fila in filas if fila["inventario"] is not None})
    diario.anotar(FASE, "guardado", parte="composicion", tramos=len(filas), conResultado=con_resultado)


def recuperar_tramos(configuracion: ConfiguracionEjecutorOperativo, directorio: Path, almacen: AlmacenTrabajos) -> bool:
    """Deja en la carpeta de tramos lo que otro trabajo ya aplicó sobre este mismo almacén de partida.

    Returns:
        Verdadero si quedó una tabla con algún tramo que la composición puede retomar.
    """
    carpeta = directorio / CARPETA_DE_TRAMOS
    base = _almacen_de_partida(directorio)
    if base is None:
        return False
    try:
        control = control_vigente(base, almacen)
        if control is None:
            diario.anotar(FASE, "ausente", parte="composicion", motivo=SIN_PUNTO)
            return False
        if control["codigo"] != codigo_de_la_composicion(configuracion):
            diario.anotar(FASE, "descartado", parte="composicion", motivo=CODIGO_DISTINTO)
            return False
        if caducado(control, datetime.now(UTC)):
            diario.anotar(FASE, "descartado", parte="composicion", motivo=CADUCADO, guardadoEn=control["guardadoEn"])
            return False
        filas = bajar_tramos(control, carpeta, almacen)
        tramos_de_composicion.escribir_tabla(carpeta, filas)
    except Exception as error:
        # Sea cual sea el fallo, lo que no se puede cotejar no se usa: la carpeta vuelve a quedar vacía y la
        # composición aplica todo.
        shutil.rmtree(carpeta, ignore_errors=True)
        carpeta.mkdir(exist_ok=True)
        diario.anotar(FASE, "descartado", parte="composicion", motivo=NO_VERIFICABLE, clase=type(error).__name__)
        return False
    con_resultado = sorted({f["fuente"] for f in filas if f["carpeta"] and (carpeta / f["carpeta"]).is_dir()})
    diario.anotar(FASE, "retomado", parte="composicion", tramos=len(filas), conResultado=con_resultado)
    return bool(filas)


# ---------------------------------------------------------------------------------------------------------------------
# El ciclo
# ---------------------------------------------------------------------------------------------------------------------


def retomar(
    configuracion: ConfiguracionEjecutorOperativo, directorio: Path, referencia: dict, almacen: AlmacenTrabajos
) -> dict[str, str]:
    """Retoma, antes de lanzar el motor, lo que otro trabajo dejó guardado y sigue siendo compatible.

    Una acción forzada (`ACCIONES_FORZADAS`) lee sus fuentes sin esperar su cadencia: no retoma entradas de fuentes,
    y lo anota. Los tramos de la composición sí los retoma, porque no deciden qué datos se leen.

    Returns:
        Lo que se añade al entorno del trabajo: si se recuperó algo o intentarlo llevó su tiempo, la hora límite
        contada desde antes de recuperarlo, para que ese tiempo salga del plazo del motor y no del resto del job.
        La carpeta de los tramos no va aquí: solo la recibe el motor (`para_componer`).
    """
    from plataforma_datos.orquestacion.ejecutor_operativo import PLAZO_CANDIDATO_S

    inicio = time.time()
    carpeta = directorio / CARPETA_DE_TRAMOS
    carpeta.mkdir()
    # Con la reanudación pedida a mano, las entradas y la hora límite ya las fijó su propio camino.
    pedida = configuracion.reanudar_entradas
    forzada = configuracion.accion in ACCIONES_FORZADAS
    if forzada and not pedida:
        diario.anotar(FASE, "descartado", parte="entradas", motivo=ACCION_FORZADA)
    with reanudacion_de_entradas._limitar(almacen, time.monotonic() + PLAZO_DE_RETOMAR_S):
        entradas = not pedida and not forzada and recuperar_entradas(configuracion, directorio, referencia, almacen)
        composicion = recuperar_tramos(configuracion, directorio, almacen)
    cuenta = entradas or composicion or time.time() - inicio >= RETOMAR_CUENTA_DESDE_S
    return {HORA_LIMITE: str(int(inicio) + PLAZO_CANDIDATO_S)} if cuenta and not pedida else {}


def para_componer(directorio: Path) -> dict[str, str]:
    """La carpeta de los tramos del trabajo, que el supervisor da al motor y a ningún otro proceso suyo.

    El motor, a su vez, la entrega solo a la orden que compone el catálogo (`herencia_del_entorno`).

    Returns:
        La variable de la carpeta con su ruta.
    """
    return {tramos_de_composicion.VARIABLE: str(directorio / CARPETA_DE_TRAMOS)}


def _anotar_uso(directorio: Path) -> None:
    """Anota qué se usó de lo retomado y qué se repitió: entradas de fuentes y tramos de la composición."""
    plan = directorio / reanudacion_de_entradas.CARPETA
    if (plan / "lectores.json").is_file():
        ofrecidas = sorted(ruta.parent.name for ruta in plan.glob("*/entrada.json"))
        usadas = [fuente for fuente in ofrecidas if (plan / fuente / "usada").is_file()]
        repetidas = [fuente for fuente in ofrecidas if fuente not in usadas]
        diario.anotar(FASE, "usado", parte="entradas", fuentes=usadas, repetidas=repetidas)
    uso = directorio / CARPETA_DE_TRAMOS / tramos_de_composicion.USO
    try:
        documento = json.loads(uso.read_bytes()) if uso.is_file() else None
    except (OSError, ValueError):
        documento = None
    if isinstance(documento, dict):
        # El archivo lo escribe la composición: una lista que no lo es cuenta como vacía.
        retomados, aplicados = (
            [str(tramo) for tramo in valor] if isinstance(valor := documento.get(campo), list) else []
            for campo in ("retomados", "aplicados")
        )
        desde = aplicados[0] if aplicados else None
        diario.anotar(FASE, "usado", parte="composicion", retomados=retomados, aplicados=aplicados, desde=desde)


def _vigilar_tramos(
    configuracion: ConfiguracionEjecutorOperativo,
    directorio: Path,
    partida: str | None,
    almacen: AlmacenTrabajos,
    senales: tuple[threading.Event, threading.Lock],
) -> None:
    """Guarda cada tramo nuevo mientras el motor compone: un job cancelado tampoco pierde los ya aplicados.

    Solo guarda con el lote de entradas ya confirmado. Hasta entonces el almacén lo usa quien sella el lote y la
    composición no ha empezado; después, el supervisor espera al motor y nadie más usa el almacén. Cada guardado
    toma el cerrojo de `senales` y, una vez dada su señal de fin, no empieza ninguno ni hace otra petición el que
    estuviera en curso.
    """
    basta, guardando = senales
    confirmacion = directorio / reanudacion_de_entradas.CONFIRMACION
    tabla = directorio / CARPETA_DE_TRAMOS / tramos_de_composicion.TABLA
    vista = None
    while not basta.wait(PAUSA_DE_VIGILANCIA_S):
        try:
            marca = tabla.stat().st_mtime_ns if confirmacion.is_file() else None
        except OSError:
            marca = None
        if marca is not None and marca != vista:
            with guardando:
                if basta.is_set():
                    return
                guardar_tramos(configuracion, directorio, partida, almacen, basta)
            vista = marca


def _queda_por_guardar(directorio: Path, partida: str | None) -> bool:
    """Dice si al salir del motor hay tramos que guardar para el siguiente ciclo.

    Returns:
        Falso si la composición no cambió el catálogo (ningún tramo dejó un resultado) o si el paquete se publicó
        en el candidato, que entonces ya no parte del mismo almacén; esto último se anota.
    """
    filas = tramos_de_composicion.leer_tabla(directorio / CARPETA_DE_TRAMOS)
    if partida is None or all(fila["carpeta"] is None for fila in filas):
        return False
    if _almacen_de_partida(directorio) != partida:
        diario.anotar(FASE, "sin-guardar", parte="composicion", motivo=PAQUETE_PUBLICADO)
        return False
    return True


def _cerrar(
    configuracion: ConfiguracionEjecutorOperativo,
    directorio: Path,
    partida: str | None,
    almacen: AlmacenTrabajos,
    vigilancia: tuple[threading.Thread, threading.Lock],
) -> None:
    """Al salir del motor guarda lo que quede por guardar y anota lo usado; ningún fallo sale de aquí.

    Si el paquete se publicó o la composición no cambió el catálogo, ni guarda ni espera a la vigilancia. Solo si
    esta estaba a mitad de un guardado se espera a la petición que tuviera en curso, porque el almacén no admite que
    el resto del trabajo lo use a la vez; ese guardado no hace ninguna petición más (`guardar_tramos`).
    """
    hilo, guardando = vigilancia
    with suppress(Exception):
        if _queda_por_guardar(directorio, partida):
            hilo.join()
            guardar_tramos(configuracion, directorio, partida, almacen)
        elif guardando.acquire(blocking=False):
            guardando.release()
        else:
            hilo.join()
    # Anotar lo usado es informativo: su fallo no cambia el resultado del ciclo ni tapa el error del motor.
    with suppress(Exception):
        _anotar_uso(directorio)


@contextmanager
def conservar(
    configuracion: ConfiguracionEjecutorOperativo, directorio: Path, base: dict, almacen: AlmacenTrabajos
) -> Iterator[None]:
    """El ámbito del motor: conserva el lote de entradas antes del paquete y los tramos de la composición.

    Los tramos se guardan mientras el motor compone y otra vez al salir, también si el motor falló o el supervisor lo
    cortó por su plazo: es lo que el siguiente ciclo retoma. El almacén de partida se identifica al entrar, antes de
    que el motor pueda sustituirlo. Un ciclo cuyo paquete se publicó o cuyo catálogo no cambió no guarda al salir.

    Yields:
        El ámbito durante el que corre el motor.
    """
    partida = _almacen_de_partida(directorio)
    basta, guardando = threading.Event(), threading.Lock()
    vigilancia = (_vigilar_tramos, configuracion, directorio, partida, almacen, (basta, guardando))
    hilo = threading.Thread(target=copy_context().run, args=vigilancia, daemon=True)
    hilo.start()
    try:
        with reanudacion_de_entradas.conservar_antes_del_paquete(configuracion, directorio, base, almacen):
            yield
    finally:
        basta.set()
        _cerrar(configuracion, directorio, partida, almacen, (hilo, guardando))
