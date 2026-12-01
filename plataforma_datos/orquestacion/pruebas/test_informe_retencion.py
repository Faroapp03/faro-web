"""Protege la identidad de las raíces y la deduplicación del informe local."""

import json
import tempfile
import unittest
from pathlib import Path

from plataforma_datos.orquestacion import informe_retencion as informe


class PruebaInformeRetencion(unittest.TestCase):
    """Los archivos del operador sirven para medir las raíces, con validación cerrada."""

    def setUp(self) -> None:
        """Prepara documentos sintéticos aislados y sus huellas."""
        temporal = tempfile.TemporaryDirectory()
        self.addCleanup(temporal.cleanup)
        self.raiz = Path(temporal.name).resolve()

    def documento(self, nombre: str, documento: dict) -> dict:
        """Prepara JSON local legible.

        Returns:
            La ficha del plan con su huella exacta.
        """
        ruta = self.raiz / nombre
        ruta.parent.mkdir(parents=True, exist_ok=True)
        ruta.write_text(json.dumps(documento, indent=2))
        return {"sha256": informe._sha(ruta.read_bytes()), "ruta": nombre}

    def test_control_alterado_y_enlace_no_se_aceptan(self) -> None:
        """El plan exige el contenido exacto y una ruta local sin enlaces."""
        ficha = self.documento("control.json", {"version": 1})
        self.assertEqual(informe._documento(ficha, self.raiz)[0], {"version": 1})
        (self.raiz / "enlace.json").symlink_to(self.raiz / ficha["ruta"])
        with self.assertRaises(ValueError):
            informe._documento({**ficha, "ruta": "enlace.json"}, self.raiz)
        (self.raiz / ficha["ruta"]).write_text('{"version":2}')
        with self.assertRaises(ValueError):
            informe._documento(ficha, self.raiz)

    def test_validada_sin_activar_no_se_equivale_a_anterior_servida(self) -> None:
        """Un manifiesto adicional solo cubre la referencia exacta de su validación."""
        huella_paquete = "a" * 64
        manifiesto = self.documento(
            "validada/manifiesto.json",
            {
                "version": 3,
                "revisionCodigo": "b" * 40,
                "manifiestoPaqueteSha256": huella_paquete,
                "estadoSha256": None,
                "archivos": [{"ruta": "datos/manifiesto.json", "sha256": huella_paquete, "bytes": 7}],
                "bytesTotales": 7,
            },
        )
        servida = {"revisionCodigo": "a" * 40, "sha256Manifiesto": "d" * 64}
        otra = {"revisionCodigo": "b" * 40, "sha256Manifiesto": manifiesto["sha256"]}
        indices = (
            {"generacion": servida, "ultimaValidadaAnterior": otra},
            {"generacion": {"revisionCodigo": "f" * 40, "sha256Manifiesto": "e" * 64}},
        )
        ref = {"baseOperativa": servida, "ultimaValidada": otra}
        self.assertEqual(informe._otras_validaciones([], indices, ref, self.raiz), (set(), 1))
        self.assertEqual(
            informe._otras_validaciones([manifiesto], indices, ref, self.raiz),
            ({("datos/manifiesto.json", huella_paquete, 7)}, 0),
        )

    def test_un_sha_en_dos_rutas_conserva_las_dos_referencias(self) -> None:
        """Una coincidencia de contenido solo deduplica el recuento por huella."""
        huella = "a" * 64
        filas = {("datos/a.json", huella, 9), ("datos/b.json", huella, 9)}
        self.assertEqual(
            informe._medir(filas),
            {"paresRutaSha256": 2, "huellas": 1, "bytesPorRutaYHuella": 18, "bytesLogicosUnicosPorHuella": 9},
        )
        with self.assertRaises(ValueError):
            informe._medir(filas | {("datos/contradiccion.json", huella, 8)})
