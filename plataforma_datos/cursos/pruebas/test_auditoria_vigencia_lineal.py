"""La auditoría de vigencia verifica cada observación una vez, sin repetirla por cada evaluación de su unidad.

Antes, cada evaluación releía y verificaba todas las observaciones de su unidad, y la auditoría crecía con el cuadrado
de la historia: con 25.511 evaluaciones y 12.982 observaciones, unas 107.000 verificaciones por auditoría, seis
auditorías por composición. Las comprobaciones son las mismas; solo deja de repetirse la misma.
"""

import sqlite3
import unittest
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

from plataforma_datos.cursos import almacen_vigencia as almacen
from plataforma_datos.cursos import catalogo
from plataforma_datos.cursos import registro_vigencia as registro
from plataforma_datos.cursos import unidades_vigencia as unidades
from plataforma_datos.cursos.pruebas import test_vigencia_unidades as casos_unidades

CORTES = 6


class AuditoriaLinealPruebas(unittest.TestCase):
    """Una unidad con varias evaluaciones: cada observación se verifica una sola vez."""

    def setUp(self) -> None:
        """Catálogo sintético con una unidad evaluada en varios cortes."""
        self.caso = casos_unidades.VigenciaUnidadesPruebas()
        self.caso.setUp()
        self.addCleanup(self.caso.doCleanups)
        self.base = self.caso.base
        solicitud = self.caso.solicitud()
        for dia in range(CORTES):
            corte = (datetime(2026, 10, 22, 10, tzinfo=UTC) + timedelta(days=dia)).isoformat()
            registro.registrar_unidad(self.base, replace(solicitud, ahora=corte))

    def contar(self, tabla: str) -> int:
        """Filas de una tabla del catálogo.

        Returns:
            El número de filas.
        """
        with sqlite3.connect(self.base) as conexion:
            return conexion.execute("SELECT count(*) FROM " + tabla).fetchone()[0]

    def test_cada_observacion_se_verifica_una_vez_por_auditoria(self) -> None:
        """Seis evaluaciones de la misma unidad no multiplican la verificación de sus observaciones."""
        self.assertEqual(self.contar("evaluaciones_vigencia"), CORTES)
        observaciones = self.contar("observaciones_vigencia")
        leer = almacen.leer_observacion_verificada
        with patch.object(almacen, "leer_observacion_verificada", side_effect=leer) as verificacion:
            registro.auditar_unidades_vigencia(self.base)
        self.assertEqual(verificacion.call_count, observaciones)

    def test_una_observacion_alterada_se_sigue_detectando(self) -> None:
        """Verificar una vez no relaja nada: un cuerpo alterado sigue haciendo fallar la auditoría."""
        with sqlite3.connect(self.base) as conexion:
            conexion.execute("UPDATE observaciones_vigencia SET huella=? WHERE rowid=1", ("0" * 64,))
        with self.assertRaises(registro.ErrorRegistroVigencia):
            registro.auditar_unidades_vigencia(self.base)

    def test_una_evaluacion_alterada_se_detecta_en_cualquier_posicion(self) -> None:
        """La segunda y la última evaluación de la unidad se verifican igual que la primera."""
        with sqlite3.connect(self.base) as conexion:
            ids = [f[0] for f in conexion.execute("SELECT id FROM evaluaciones_vigencia ORDER BY corte_us")]
        for posicion in (1, len(ids) - 1):
            with self.subTest(posicion=posicion):
                copia = self.base.with_name(f"alterada-{posicion}.sqlite")
                with sqlite3.connect(self.base) as origen, sqlite3.connect(copia) as destino:
                    origen.backup(destino)
                    destino.execute(
                        "UPDATE evaluaciones_vigencia SET contenido=json_set(contenido,'$.alterada',1) WHERE id=?",
                        (ids[posicion],),
                    )
                with self.assertRaises(registro.ErrorRegistroVigencia):
                    registro.auditar_unidades_vigencia(copia)

    def test_la_revision_que_cita_una_observacion_borrada_se_detecta(self) -> None:
        """Sin la observación citada, la evaluación ya no se puede reconstruir y la auditoría falla."""
        with sqlite3.connect(self.base) as conexion:
            conexion.execute(
                "DELETE FROM observaciones_vigencia WHERE rowid=(SELECT min(rowid) FROM observaciones_vigencia)"
            )
        with self.assertRaises(registro.ErrorRegistroVigencia):
            registro.auditar_unidades_vigencia(self.base)

    def test_la_auditoria_no_cambia_las_observaciones(self) -> None:
        """Leer cada observación una vez y compartirla no escribe nada en el catálogo."""
        consulta = "SELECT * FROM observaciones_vigencia ORDER BY rowid"
        with sqlite3.connect(self.base) as conexion:
            antes = conexion.execute(consulta).fetchall()
        registro.auditar_unidades_vigencia(self.base)
        with sqlite3.connect(self.base) as conexion:
            self.assertEqual(conexion.execute(consulta).fetchall(), antes)

    def test_una_clave_de_unidad_no_textual_se_rechaza(self) -> None:
        """Una clave guardada como BLOB no puede quedar sin auditar.

        La rechazan ya la verificación de relaciones de unidades (admisión) y la de revisiones (auditoría de historia
        llamada directamente); la comprobación de clave textual de la auditoría queda como respaldo.
        """
        with sqlite3.connect(self.base) as conexion:
            conexion.execute("UPDATE observaciones_vigencia SET unidad_clave=CAST(unidad_clave AS BLOB) WHERE rowid=1")
        with self.assertRaises(registro.ErrorRegistroVigencia):
            registro.auditar_unidades_vigencia(self.base)
        conexion = catalogo.abrir_lectura(self.base)
        self.addCleanup(conexion.close)
        conexion.execute("BEGIN")
        with self.assertRaises(registro.ErrorRegistroVigencia):
            unidades.verificar_historia_de_vigencia(conexion)

    def test_la_auditoria_exige_una_transaccion_abierta(self) -> None:
        """Fuera de una transacción el contenido podría cambiar entre unidades: no se audita."""
        conexion = catalogo.abrir_lectura(self.base)
        self.addCleanup(conexion.close)
        with self.assertRaises(registro.ErrorRegistroVigencia):
            unidades.verificar_historia_de_vigencia(conexion)


class AuditoriaDosUnidadesPruebas(unittest.TestCase):
    """Dos unidades, una de ellas solo con observaciones: todas se verifican una vez."""

    def setUp(self) -> None:
        """Recurso y edición evaluados en tres cortes; después la edición se queda sin evaluaciones."""
        self.caso = casos_unidades.VigenciaUnidadesPruebas()
        self.caso.setUp()
        self.addCleanup(self.caso.doCleanups)
        self.base = self.caso.base
        recurso, edicion = self.caso.solicitud(), self.caso.solicitud("edicion")
        for dia in range(3):
            corte = (datetime(2026, 10, 22, 10, tzinfo=UTC) + timedelta(days=dia)).isoformat()
            registro.registrar_unidad(self.base, replace(recurso, ahora=corte))
            registro.registrar_unidad(self.base, replace(edicion, ahora=corte))
        with sqlite3.connect(self.base) as conexion:
            ids = [f[0] for f in conexion.execute("SELECT id FROM evaluaciones_vigencia WHERE edicion_id IS NOT NULL")]
            marcas = ",".join("?" * len(ids))
            conexion.execute(f"DELETE FROM cambios_decision_vigencia WHERE evaluacion_id IN ({marcas})", ids)
            conexion.execute(f"DELETE FROM evaluaciones_vigencia WHERE id IN ({marcas})", ids)
            self.sin_evaluaciones = conexion.execute(
                "SELECT rowid FROM observaciones_vigencia WHERE edicion_id IS NOT NULL"
            ).fetchone()[0]
            self.observaciones = conexion.execute("SELECT count(*) FROM observaciones_vigencia").fetchone()[0]

    def test_todas_las_observaciones_se_verifican_una_vez(self) -> None:
        """También la de la unidad que no tiene evaluaciones."""
        leer = almacen.leer_observacion_verificada
        with patch.object(almacen, "leer_observacion_verificada", side_effect=leer) as verificacion:
            registro.auditar_unidades_vigencia(self.base)
        self.assertEqual(self.observaciones, 2)
        self.assertEqual(verificacion.call_count, self.observaciones)

    def test_la_observacion_alterada_de_una_unidad_sin_evaluaciones_se_detecta(self) -> None:
        """Que ninguna evaluación la cite no la deja fuera de la auditoría."""
        with sqlite3.connect(self.base) as conexion:
            conexion.execute(
                "UPDATE observaciones_vigencia SET huella=? WHERE rowid=?", ("0" * 64, self.sin_evaluaciones)
            )
        with self.assertRaises(registro.ErrorRegistroVigencia):
            registro.auditar_unidades_vigencia(self.base)


if __name__ == "__main__":
    unittest.main()
