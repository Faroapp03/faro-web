"""Marcas físicas de evidencias directas e indexadas que comparten los mismos trozos."""

import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from plataforma_datos.cursos import admision_catalogo as admision
from plataforma_datos.cursos import trozos_catalogo as trozos
from plataforma_datos.orquestacion.archivos_catalogo_generacion import _evidencias_de_catalogo


class EvidenciasCatalogoGeneracion(unittest.TestCase):
    """El plan conserva ambos descriptores y una sola copia de cada trozo alcanzable."""

    def test_trozo_compartido_reconstruye_dos_referencias(self) -> None:
        """La referencia directa y la indexada se reconstruyen solo con los archivos seleccionados."""
        with tempfile.TemporaryDirectory() as t:
            area = Path(t)
            evidencia = area / "evidencias"
            contenido = b"f" * trozos.UMBRAL
            huella = hashlib.sha256(contenido).hexdigest()
            directa, indexada = (evidencia / nombre for nombre in ("directa.ref", "indexada.ref"))
            for ruta in (directa, indexada):
                trozos.conservar(ruta, contenido, huella)
            indice = area / "control.json"
            fila = {"archivo": indexada.relative_to(area).as_posix(), "sha256": huella}
            indice.write_text(json.dumps({"schema_version": 1, "archivos_conservados": [fila]}))
            control = admision.ReferenciaArchivo(ruta=indice, sha256=hashlib.sha256(indice.read_bytes()).hexdigest())
            solicitud = admision.SolicitudAdmision(
                snapshot=control,
                procedencia={"directa": admision.ReferenciaArchivo(ruta=directa, sha256=huella)},
                indices_evidencias={"inventario": admision.IndiceEvidencias(archivo=control, raiz=area)},
                validacion_destino=area / "validacion.json",
            )
            necesarias = _evidencias_de_catalogo(area, solicitud)
            piezas = set((evidencia / "trozos").glob("*.trozo"))
            self.assertTrue(piezas)
            self.assertEqual(necesarias, {directa, indexada} | piezas)
            restaurada = area / "restaurada"
            for fuente in necesarias:
                destino = restaurada / fuente.relative_to(area)
                destino.parent.mkdir(parents=True, exist_ok=True)
                destino.write_bytes(fuente.read_bytes())
            for ruta in (directa, indexada):
                self.assertEqual(
                    trozos.leer(restaurada / ruta.relative_to(area), huella, limite=len(contenido)), contenido
                )
