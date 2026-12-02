"""Protege la identidad de las raíces y la deduplicación del informe local."""

import json
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import patch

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

    def _retorno_archivado(self, version: int) -> tuple[set, dict, dict]:
        base = {
            (informe.PREFIJO + informe.almacen_catalogo.CONTROL, "1" * 64, 10),
            (informe.PREFIJO + "validacion.json", "2" * 64, 20),
        }
        identidad = informe._identidad_catalogo(base, informe.PREFIJO)
        tramo = {
            "fuente": "claude_academy",
            "tipo": informe.tramos_de_composicion.VALIDADO,
            "firma": "f" * 64,
            "desde": identidad,
            "hasta": identidad,
            "corte": "2026-12-01",
            "inventario": None,
        }
        tabla = {"version": 1, "tramos": [tramo]}
        canon = informe.canonico(tabla)
        control = {
            "version": version,
            "base": identidad,
            "codigo": "b" * 64,
            "runId": "123",
            "guardadoEn": "2026-12-01T04:00:00Z",
            "tabla": {"sha256": informe._sha(canon), "bytes": len(canon)},
        }
        if version == informe.VERSION_CONTROL:
            control["revisionReserva"] = 114
        fichas = {
            "control": self.documento("control.json", control),
            "tabla": self.documento("tabla.json", tabla),
            "inventarios": ".",
        }
        return base, control, fichas

    def test_control_retorno_v2_y_reserva_alterada(self) -> None:
        """El lector de disco coteja el control v2, su reserva y la tabla sellada."""
        base, control, fichas = self._retorno_archivado(2)
        corte = datetime(2026, 12, 2, tzinfo=UTC)
        _, datos = informe._retorno(fichas, base, self.raiz, corte)
        self.assertEqual((datos["revisionReserva"], datos["tramos"]), (114, 1))
        for invalida in (0, True, -1, "114"):
            with self.subTest(reserva=invalida), self.assertRaises(ValueError):
                ficha = self.documento("control-invalido.json", {**control, "revisionReserva": invalida})
                informe._retorno({**fichas, "control": ficha}, base, self.raiz, corte, permitir_archivado=True)
        tabla = self.documento("otra-tabla.json", {"version": 1, "tramos": []})
        with self.assertRaises(ValueError):
            informe._retorno({**fichas, "tabla": tabla}, base, self.raiz, corte, permitir_archivado=True)

    def test_parcial_omite_controles_sin_ocultar_un_fichero_alterado(self) -> None:
        """Un control ausente se declara no acreditado; uno suministrado siempre se verifica."""
        actual = {"generacion": {}, "ultimaValidadaAnterior": None}
        anterior = {"generacion": {}}
        referencia = {"baseOperativa": {}, "ultimaValidada": None, "revisionReserva": 114}
        ficha = self.documento("referencia.json", referencia)
        plan = {
            "version": 1,
            "parcial": True,
            "corteUtc": "2026-12-02T00:00:00Z",
            "vigente": {"id": "vigente"},
            "anterior": {"id": "anterior"},
            "base": {"referencia": ficha, "manifiesto": {}},
        }
        self.enterContext(
            patch.object(
                informe,
                "_publicacion",
                side_effect=lambda fichas, _directorio: (
                    (actual, "2026-12-01T23:00:00+00:00", set())
                    if fichas["id"] == "vigente"
                    else (anterior, "2026-11-30T23:00:00+00:00", set())
                ),
            )
        )
        self.enterContext(patch.object(informe, "_generacion", return_value=set()))
        ruta = self.raiz / self.documento("plan.json", plan)["ruta"]
        resultado = informe.informar(ruta)
        self.assertEqual(resultado["lote"]["estado"], "no-acreditado")
        self.assertEqual(resultado["retorno"]["estado"], "no-acreditado")
        self.assertEqual(resultado["cobertura"], "parcial")
        self.assertIsNone(resultado["objetosBorrables"])
        self.assertNotIn("lote", resultado["raices"])
        self.assertNotIn("retorno", resultado["raices"])

        _, _, retorno = self._retorno_archivado(2)
        for nombre, error in (("control.json", ValueError), ("ausente.json", FileNotFoundError)):
            with self.subTest(nombre=nombre), self.assertRaises(error):
                control = {"ruta": nombre, "sha256": "0" * 64}
                self.documento("plan.json", {**plan, "retorno": {**retorno, "control": control}})
                informe.informar(ruta)
        for opciones in ({}, {"parcial": False, "lote": None, "retorno": None}):
            with self.subTest(opciones=opciones), self.assertRaises(ValueError):
                self.documento("plan.json", {k: v for k, v in plan.items() if k != "parcial"} | opciones)
                informe.informar(ruta)

    def test_control_historico_no_se_confunde_con_el_actual(self) -> None:
        """El control anterior conserva su raíz documental y requiere plan parcial."""
        base, _, fichas = self._retorno_archivado(1)
        otra = {(ruta, "3" * 64, tamano) for ruta, _, tamano in base}
        corte = datetime(2026, 12, 2, tzinfo=UTC)
        with self.assertRaises(ValueError):
            informe._retorno(fichas, otra, self.raiz, corte)
        _, datos = informe._retorno(fichas, otra, self.raiz, corte, permitir_archivado=True)
        self.assertEqual(datos["estado"], "archivado")
