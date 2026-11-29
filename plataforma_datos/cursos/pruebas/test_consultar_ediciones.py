"""Varias ediciones en una misma instantánea: el mismo resultado que una a una, con una sola verificación."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from plataforma_datos.cursos import catalogo
from plataforma_datos.cursos import registro_vigencia as registro
from plataforma_datos.cursos.pruebas.test_catalogo import lote_base
from plataforma_datos.cursos.pruebas.test_vigencia import OFERTA, ficha, politica

# Ediciones que no existen en el catálogo: recorren la misma consulta y responden «edicion_no_identificada».
AJENAS = tuple(f"edicion-ajena-{numero}" for numero in range(20))
# Lo que devolvía consultar_edicion (código de 5f2fed84) para una edición que no está en el catálogo.
NO_IDENTIFICADA = {
    "estado_registro": "no_disponible",
    "evaluacion": None,
    "evaluacion_id": None,
    "huella_registro": None,
    "motivo": "edicion_no_identificada",
    "proximo_reintento": None,
    "publicacion_confirmada": None,
    "visibilidad_publica": "sin_confirmacion",
}


class ConsultarEdicionesPruebas(unittest.TestCase):
    """Un catálogo V10 temporal con una edición evaluada; nunca se abre una SQLite real."""

    def setUp(self) -> None:
        """Crea el catálogo y registra una evaluación real de edicion-1."""
        temporal = tempfile.TemporaryDirectory(prefix="consultar ediciones ñ ")
        self.addCleanup(temporal.cleanup)
        self.base = Path(temporal.name) / "catalogo.sqlite"
        catalogo.cargar_lote(self.base, lote_base())
        observacion = ficha()
        observacion["detalle"]["identidad_observada"] = "edicion-1"
        registro.registrar_evaluacion(
            self.base,
            registro.SolicitudEvaluacion(
                edicion_id="edicion-1",
                oferta={**OFERTA, "id": "edicion-1"},
                observaciones=[observacion],
                politica=politica(),
                ahora="2026-10-22T10:00:00Z",
            ),
        )

    def verificaciones(self, ids: tuple[str, ...]) -> int:
        """Cuenta las verificaciones del esquema de vigencia al consultar esas ediciones juntas.

        Returns:
            Cuántas veces se verificó el registro.
        """
        with patch.object(
            registro, "exigir_esquema_de_vigencia", wraps=registro.exigir_esquema_de_vigencia
        ) as verificar:
            registro.consultar_ediciones(self.base, ids)
        return verificar.call_count

    def test_juntas_dan_los_mismos_bytes_que_las_lecturas_sueltas(self) -> None:
        """Cada edición sale como la lee otra consulta en su propia conexión, con el orden pedido.

        La edición del catálogo se contrasta con listar_ediciones, que la lee por su cuenta en otra conexión; las que
        no existen, con el valor fijado que daba la consulta de una sola edición antes de agruparlas.
        """
        ids = ("edicion-1", *AJENAS)
        juntas = registro.consultar_ediciones(self.base, ids)
        self.assertEqual(tuple(juntas), ids)
        self.assertEqual(juntas["edicion-1"]["estado_registro"], "evaluado")
        (suelta,) = registro.listar_ediciones(self.base)["ediciones"]
        self.assertEqual(json.dumps(juntas["edicion-1"], sort_keys=True), json.dumps(suelta, sort_keys=True))
        for id in AJENAS:
            self.assertEqual(juntas[id], {**NO_IDENTIFICADA, "edicion_id": id})

    def test_sin_ediciones_no_se_abre_la_base(self) -> None:
        """Una consulta vacía no lee nada, ni siquiera una base ilegible."""
        with patch.object(catalogo, "abrir_lectura", side_effect=AssertionError("no debía abrirse")):
            self.assertEqual(registro.consultar_ediciones(self.base, set()), {})

    def test_sin_catalogo_cada_edicion_queda_no_disponible(self) -> None:
        """Sin base no se inventa nada, igual que en la consulta de una sola edición."""
        ausente = self.base.with_name("no-existe.sqlite")
        juntas = registro.consultar_ediciones(ausente, ("edicion-1", AJENAS[0]))
        self.assertEqual({e["estado_registro"] for e in juntas.values()}, {"no_disponible"})
        self.assertFalse(ausente.exists())

    def test_la_verificacion_del_registro_no_crece_con_el_numero_de_ediciones(self) -> None:
        """Una instantánea se verifica las mismas veces para 1 que para 21 ediciones: el coste no es cuadrático."""
        una = self.verificaciones(("edicion-1",))
        self.assertGreaterEqual(una, 1)
        self.assertEqual(self.verificaciones(("edicion-1", *AJENAS)), una)

    def test_un_registro_alterado_sigue_rechazandose_al_consultar_juntas(self) -> None:
        """La verificación una vez por instantánea no se salta: un esquema inválido para toda la consulta."""
        with (
            patch.object(registro, "exigir_esquema_de_vigencia", side_effect=registro.ErrorRegistroVigencia("x")),
            self.assertRaises((registro.ErrorRegistroVigencia, catalogo.ErrorCatalogo)),
        ):
            registro.consultar_ediciones(self.base, ("edicion-1", *AJENAS))


if __name__ == "__main__":
    unittest.main()
