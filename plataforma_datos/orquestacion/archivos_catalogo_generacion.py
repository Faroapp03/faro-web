"""El inventario de generación transporta las evidencias del catálogo admitido y sus trozos compartidos."""

from pathlib import Path

from plataforma_datos.comun.entrada_salida import sha256
from plataforma_datos.cursos import admision_catalogo, almacen_catalogo, trozos_catalogo
from plataforma_datos.orquestacion.archivos_de_generacion import _arbol, _exigir


def _evidencias_de_catalogo(area: Path, solicitud: admision_catalogo.SolicitudAdmision) -> set[Path]:
    """Alcanza cada cuerpo y sus trozos desde los índices y la procedencia de la admisión verificada.

    Returns:
        Archivos físicos necesarios bajo evidencias/, incluidas las piezas compartidas y los formatos históricos.
    """
    carpeta = area / "evidencias"
    referencias = {r.ruta: r.sha256 for r in solicitud.procedencia.values() if r.ruta.is_relative_to(carpeta)}
    for indice in solicitud.indices_evidencias.values():
        for prueba in admision_catalogo.leer_pruebas_indice_referenciado(indice.archivo):
            ruta = indice.raiz / prueba.archivo
            if ruta.is_relative_to(carpeta):
                _exigir(referencias.setdefault(ruta, prueba.sha256) == prueba.sha256)
    archivos = set(referencias)
    for ruta, huella in referencias.items():
        manifiesto = trozos_catalogo.manifiesto_de(ruta, huella, limite=admision_catalogo.MAX_ENTRADA)
        if manifiesto is not None:
            archivos.update(trozos_catalogo.ruta_trozo(ruta, sha) for sha, _ in manifiesto.trozos)
    return archivos


def archivos_del_catalogo(raiz: Path, *, nueva_generacion: bool) -> set[str]:
    """Selecciona el catálogo admitido bajo el cerrojo del exportador o comprueba una generación anterior.

    Returns:
        Rutas que pertenecen al catálogo en el árbol operativo.
    """
    area = raiz / almacen_catalogo.RUTA
    if not area.exists() and not area.is_symlink():
        return set()
    solicitud = almacen_catalogo.solicitud(area)
    # Es una instantánea cerrada e inmutable. La admisión rechaza WAL, SHM y journal;
    # el cerrojo común impide publicarla mientras se seleccionan y copian sus bytes.
    admision_catalogo.exigir_snapshot_admitido(solicitud, sha256_validacion=sha256(solicitud.validacion_destino))
    archivos = set(_arbol(area))
    if nueva_generacion:
        # Una generación sellada puede contener sobrantes históricos: al restaurarla se verifica todo su manifiesto.
        vivas = _evidencias_de_catalogo(area, solicitud)
        _exigir(vivas <= archivos)
        archivos = {p for p in archivos if not p.is_relative_to(area / "evidencias") or p in vivas}
    return {p.relative_to(raiz).as_posix() for p in archivos}
