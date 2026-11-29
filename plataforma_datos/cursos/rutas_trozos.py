"""Recorre y fija las carpetas de evidencias desde la raíz hasta el cierre de la lectura."""

import errno
import os
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, ExitStack, contextmanager
from pathlib import Path


class ErrorTrozos(ValueError):
    """Cuerpo, manifiesto o trozo que no cumple el contrato; nunca se devuelve su contenido."""


def exigir(condicion: object, mensaje: str) -> None:
    """Rechaza una condición incumplida.

    Raises:
        ErrorTrozos: Si la condición no se cumple.
    """
    if not condicion:
        raise ErrorTrozos(mensaje)


@contextmanager
def _abrir_carpeta(carpeta: Path) -> Iterator[int]:
    """Fija la carpeta desde la raíz, sin seguir enlaces en ningún componente.

    Yields:
        El descriptor que fija esta carpeta hasta terminar la lectura.

    Raises:
        ErrorTrozos: Si falta la carpeta o un componente atraviesa un enlace.
        OSError: Si falla otra operación del sistema de archivos.
    """
    absoluta = carpeta.absolute()
    exigir(".." not in absoluta.parts, "Ruta de trozos no canónica")
    banderas = os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY
    descriptor = os.open(absoluta.anchor, banderas)
    try:
        for componente in absoluta.parts[1:]:
            siguiente = os.open(componente, banderas, dir_fd=descriptor)
            os.close(descriptor)
            descriptor = siguiente
        yield descriptor
    except FileNotFoundError as error:
        raise ErrorTrozos("Trozo ausente") from error
    except OSError as error:
        if error.errno in (errno.ELOOP, errno.ENOTDIR):
            raise ErrorTrozos("Ruta de trozos con enlace simbólico o componente no válido") from error
        raise
    finally:
        os.close(descriptor)


type AbrirCarpeta = Callable[[Path], AbstractContextManager[int]]


@contextmanager
def abrir_y_contrastar(carpeta: Path) -> Iterator[int]:
    """Abre la carpeta sin enlaces y vuelve a resolver desde la raíz su identidad final.

    Yields:
        Descriptor mantenido hasta terminar la comprobación.
    """
    with _abrir_carpeta(carpeta) as descriptor:
        yield descriptor
        with _abrir_carpeta(carpeta) as actual:
            exigir(os.path.samestat(os.fstat(descriptor), os.fstat(actual)), "Carpeta de evidencias reemplazada")


@contextmanager
def fijar_carpetas(maximo: int) -> Iterator[AbrirCarpeta]:
    """Fija un cupo de carpetas por índice y vuelve a recorrer sus ancestros antes de aceptar el resultado.

    Yields:
        Una función que presta un descriptor. Por encima del cupo comprueba cada apertura individualmente.
    """
    maximo_sistema = os.sysconf("SC_OPEN_MAX")
    cupo = max(0, min(maximo, maximo_sistema // 4, maximo_sistema - 16))
    fijadas: dict[Path, int] = {}
    with ExitStack() as salida:

        @contextmanager
        def abrir(carpeta: Path) -> Iterator[int]:
            if carpeta in fijadas:
                yield fijadas[carpeta]
            elif len(fijadas) < cupo:
                fijadas[carpeta] = salida.enter_context(abrir_y_contrastar(carpeta))
                yield fijadas[carpeta]
            else:
                with abrir_y_contrastar(carpeta) as descriptor:
                    yield descriptor

        yield abrir
