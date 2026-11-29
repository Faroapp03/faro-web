"""La memoria de veredictos no cambia ningún veredicto: toda alteración obliga a repetir la auditoría y se detecta.

Con la memoria llena por la auditoría de un catálogo íntegro, se audita una copia con una sola alteración: cada
columna de cada fila que lee la auditoría de una unidad (observaciones, revisiones y evaluaciones), cada fila borrada
o duplicada, cada nodo de contenido compartido y la firma del código. En cada caso se exige que la memoria no dé por
auditada la unidad afectada, que el veredicto sea el mismo que sin memoria y que la alteración se detecte.
"""

import os
import shutil
import sqlite3
import unittest
from collections.abc import Iterator
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from plataforma_datos.cursos import admision_catalogo as admision
from plataforma_datos.cursos import almacen_vigencia as almacen
from plataforma_datos.cursos import catalogo
from plataforma_datos.cursos import registro_vigencia as registro
from plataforma_datos.cursos import veredictos_vigencia as veredictos
from plataforma_datos.cursos.pruebas import test_vigencia_unidades as casos_unidades

CORTES = 3
LEJOS = 1000
JSON_DE_OBJETO = {"observaciones_vigencia": ("contenido",), "evaluaciones_vigencia": ("contenido",)}
# Para llevar una fila a otra unidad sin chocar con su clave única, se cambia también esta columna.
UNICA = {
    "observaciones_vigencia": "observacion_id=observacion_id||'-movida'",
    "revisiones_observaciones_vigencia": "huella_ids=huella_ids||'-movida'",
    "evaluaciones_vigencia": "corte_us=corte_us+7",
}
RECHAZOS = (ValueError, TypeError, LookupError, sqlite3.Error)


def veredicto(base: Path) -> str | None:
    """Audita la vigencia del catálogo.

    Returns:
        None si la auditoría lo acepta; si lo rechaza, el tipo y el texto del rechazo.
    """
    try:
        registro.auditar_unidades_vigencia(base)
    except RECHAZOS as error:
        return f"{type(error).__name__}: {error}"
    return None


def _otro_valor(valor: object) -> object:
    if valor is None:
        return "x"
    if isinstance(valor, int):
        return valor + 1
    return str(valor) + "x"


class CatalogoConHistoria(unittest.TestCase):
    """Dos unidades (un recurso y una edición) con tres evaluaciones cada una, en un catálogo sintético."""

    def setUp(self) -> None:
        """Crea el catálogo, comprueba que es íntegro y prepara la carpeta de las copias alteradas."""
        self.caso = casos_unidades.VigenciaUnidadesPruebas()
        self.caso.setUp()
        self.addCleanup(self.caso.doCleanups)
        self.base = self.caso.base
        recurso, edicion = self.caso.solicitud(), self.caso.solicitud("edicion")
        for dia in range(CORTES):
            corte = (datetime(2026, 10, 22, 10, tzinfo=UTC) + timedelta(days=dia)).isoformat()
            registro.registrar_unidad(self.base, replace(recurso, ahora=corte))
            registro.registrar_unidad(self.base, replace(edicion, ahora=corte))
        with sqlite3.connect(self.base) as conexion:
            self.unidades = {f[0] for f in conexion.execute("SELECT unidad_clave FROM evaluaciones_vigencia")}
        self.assertEqual(len(self.unidades), 2)
        self.assertIsNone(veredicto(self.base))
        self.copias = 0

    def filas(self, tabla: str) -> list[sqlite3.Row]:
        """Lee una tabla del catálogo íntegro.

        Returns:
            Sus filas, con su identificador físico en `_fila`.
        """
        conexion = sqlite3.connect(self.base)
        conexion.row_factory = sqlite3.Row
        try:
            return conexion.execute("SELECT rowid AS _fila, * FROM " + tabla + " ORDER BY rowid").fetchall()
        finally:
            conexion.close()

    def alterada(self, sentencia: str, parametros: tuple = ()) -> Path | None:
        """Copia el catálogo y le aplica una sola alteración, sin que SQLite la impida con sus restricciones.

        Returns:
            La copia alterada, o None si la alteración choca con una clave única y no llega a escribirse.
        """
        self.copias += 1
        copia = self.base.with_name(f"alterada-{self.copias}.sqlite")
        shutil.copyfile(self.base, copia)
        conexion = sqlite3.connect(copia)
        try:
            conexion.execute("PRAGMA ignore_check_constraints=ON")
            cambiadas = conexion.execute(sentencia, parametros).rowcount
            conexion.commit()
        except sqlite3.IntegrityError:
            return None
        finally:
            conexion.close()
        self.assertGreaterEqual(cambiadas, 1, sentencia)
        return copia

    def reutilizables(self, copia: Path) -> set[str]:
        """Pregunta a la memoria activa, sobre la copia, qué unidades daría por auditadas.

        Returns:
            Las unidades que la memoria no volvería a auditar.
        """
        conexion = catalogo.abrir_lectura(copia)
        try:
            conexion.execute("BEGIN")
            pasada = veredictos.Pasada(conexion)
            return {unidad for unidad in pasada.unidades if pasada.ya_verificada(unidad) is not None}
        finally:
            conexion.close()

    def contrastar(self, copia: Path, afectadas: set[str], *, detectable: bool = True) -> None:
        """Exige que la memoria repita la auditoría de las unidades afectadas y no cambie el veredicto."""
        sin_memoria = veredicto(copia)
        with veredictos.memoria():
            self.assertIsNone(veredicto(self.base))
            self.assertEqual(veredictos.recuento(), (len(self.unidades), 0))
            self.assertEqual(self.reutilizables(self.base), self.unidades)
            self.assertFalse(afectadas & self.reutilizables(copia), "la memoria da por auditada una unidad alterada")
            # La pregunta anterior ya dejó la memoria como la deja una auditoría de la copia; se repite desde cero.
        with veredictos.memoria():
            self.assertIsNone(veredicto(self.base))
            con_memoria = veredicto(copia)
        self.assertEqual(con_memoria, sin_memoria)
        if detectable:
            self.assertIsNotNone(sin_memoria, "la auditoría completa no detecta esta alteración")


class AlteracionesDeLasFilasDeUnaUnidad(CatalogoConHistoria):
    """Cada columna de cada fila de las tres tablas de la unidad, y cada fila borrada o duplicada."""

    def casos(self) -> Iterator[tuple[str, sqlite3.Row, str, object]]:
        """Recorre cada celda de las tres tablas con el valor distinto que se le pondrá.

        Yields:
            La tabla, la fila, la columna y el valor nuevo.
        """
        for tabla in veredictos.TABLAS_DE_UNIDAD:
            filas = self.filas(tabla)
            self.assertTrue(filas, tabla)
            for fila in filas:
                for columna in tuple(fila.keys()):
                    if columna != "_fila":
                        yield tabla, fila, columna, _otro_valor(fila[columna])

    def test_cada_columna_de_cada_fila_obliga_a_repetir_y_se_detecta(self) -> None:
        """Ninguna columna queda fuera de la clave: cambiar cualquiera repite la auditoría de su unidad."""
        probadas = 0
        for tabla, fila, columna, valor in self.casos():
            with self.subTest(tabla=tabla, fila=fila["_fila"], columna=columna):
                sentencia = f"UPDATE {tabla} SET {columna}=? WHERE rowid=?"
                copia = self.alterada(sentencia, (valor, fila["_fila"]))
                if copia is None and isinstance(valor, int):
                    # El valor siguiente ya era de otra fila con clave única: se prueba uno que no existe.
                    copia = self.alterada(sentencia, (valor + LEJOS, fila["_fila"]))
                self.assertIsNotNone(copia, "la alteración no llegó a escribirse")
                self.contrastar(copia, {fila["unidad_clave"]})
                probadas += 1
        celdas = sum(len(self.filas(t)) * (len(self.filas(t)[0].keys()) - 1) for t in veredictos.TABLAS_DE_UNIDAD)
        self.assertEqual(probadas, celdas)

    def test_un_json_valido_con_otro_contenido_obliga_a_repetir_y_se_detecta(self) -> None:
        """Un contenido que sigue siendo JSON válido pero dice otra cosa tampoco pasa por auditado."""
        for tabla, columnas in JSON_DE_OBJETO.items():
            for fila in self.filas(tabla):
                for columna in columnas:
                    with self.subTest(tabla=tabla, fila=fila["_fila"], columna=columna):
                        copia = self.alterada(
                            f"UPDATE {tabla} SET {columna}=json_set({columna},'$.alterada',1) WHERE rowid=?",
                            (fila["_fila"],),
                        )
                        self.contrastar(copia, {fila["unidad_clave"]})

    def test_mover_una_fila_a_otra_unidad_obliga_a_repetir_las_dos(self) -> None:
        """La fila deja de estar en una unidad y aparece en la otra: ninguna de las dos conserva su veredicto."""
        for tabla in veredictos.TABLAS_DE_UNIDAD:
            for fila in self.filas(tabla):
                (otra,) = self.unidades - {fila["unidad_clave"]}
                with self.subTest(tabla=tabla, fila=fila["_fila"]):
                    copia = self.alterada(
                        f"UPDATE {tabla} SET unidad_clave=?, {UNICA[tabla]} WHERE rowid=?", (otra, fila["_fila"])
                    )
                    self.assertIsNotNone(copia)
                    self.contrastar(copia, set(self.unidades))

    def test_borrar_cualquier_fila_obliga_a_repetir_y_no_cambia_el_veredicto(self) -> None:
        """Una observación referida, una revisión o una evaluación borradas: su unidad se audita de nuevo.

        Borrar una observación o una revisión citadas se detecta siempre. La auditoría completa no encadena las
        evaluaciones entre sí: borrar una que ningún cambio de decisión cita no se detecta, con memoria o sin ella;
        ahí se exige que la unidad se audite de nuevo y que el veredicto sea el mismo.
        """
        cambios = self.filas("cambios_decision_vigencia")
        citadas = {fila["evaluacion_id"] for fila in cambios} | {fila["anterior_id"] for fila in cambios}
        for tabla in veredictos.TABLAS_DE_UNIDAD:
            for fila in self.filas(tabla):
                with self.subTest(tabla=tabla, fila=fila["_fila"]):
                    copia = self.alterada(f"DELETE FROM {tabla} WHERE rowid=?", (fila["_fila"],))
                    detectable = tabla != "evaluaciones_vigencia" or fila["id"] in citadas
                    self.contrastar(copia, {fila["unidad_clave"]}, detectable=detectable)

    def test_una_fila_anadida_obliga_a_repetir(self) -> None:
        """Una fila nueva en cualquiera de las tres tablas cambia la clave de su unidad."""
        nuevas = {
            "observaciones_vigencia": ("observacion_id", "observacion-anadida"),
            "revisiones_observaciones_vigencia": ("huella_ids", "f" * 64),
            "evaluaciones_vigencia": ("corte_us", 1),
        }
        for tabla, (columna, valor) in nuevas.items():
            fila = self.filas(tabla)[0]
            nombres = [c for c in tuple(fila.keys()) if c not in ("_fila", "id")]
            valores = [valor if c == columna else fila[c] for c in nombres]
            with self.subTest(tabla=tabla):
                copia = self.alterada(
                    f"INSERT INTO {tabla}({','.join(nombres)}) VALUES({','.join('?' for _ in nombres)})",
                    tuple(valores),
                )
                self.contrastar(copia, {fila["unidad_clave"]})


class AlteracionesDeLoCompartido(CatalogoConHistoria):
    """Los nodos de contenido compartido, la firma del código y lo que se comprueba fuera de la memoria."""

    def test_cada_nodo_de_contenido_alterado_olvida_todos_los_veredictos(self) -> None:
        """Un nodo compartido puede servir a cualquier unidad: si cambia uno, se auditan todas otra vez."""
        nodos = self.filas("contenidos_vigencia")
        self.assertGreater(len(nodos), 2)
        for nodo in nodos:
            for columna in ("sha256", "contenido"):
                with self.subTest(nodo=nodo["id"], columna=columna):
                    copia = self.alterada(
                        f"UPDATE contenidos_vigencia SET {columna}=? WHERE id=?", (nodo[columna] + " ", nodo["id"])
                    )
                    if copia is not None:
                        self.contrastar(copia, set(self.unidades))

    def test_un_nodo_borrado_o_renumerado_olvida_todos_los_veredictos(self) -> None:
        """Quitar el último nodo, uno intermedio o cambiar su identificador invalida el prefijo recordado."""
        nodos = self.filas("contenidos_vigencia")
        for nombre, sentencia, parametros in (
            ("último", "DELETE FROM contenidos_vigencia WHERE id=?", (nodos[-1]["id"],)),
            ("intermedio", "DELETE FROM contenidos_vigencia WHERE id=?", (nodos[len(nodos) // 2]["id"],)),
            ("renumerado", "UPDATE contenidos_vigencia SET id=id+1000 WHERE id=?", (nodos[-1]["id"],)),
        ):
            with self.subTest(nodo=nombre):
                self.contrastar(self.alterada(sentencia, parametros), set(self.unidades))

    def test_un_nodo_nuevo_al_final_conserva_los_veredictos(self) -> None:
        """El crecimiento normal de la tabla no invalida nada: la memoria sirve entre instantáneas sucesivas."""
        copia = self.alterada("INSERT INTO contenidos_vigencia(sha256,contenido) VALUES(?,?)", ("a" * 64, "[]"))
        with veredictos.memoria():
            self.assertIsNone(veredicto(self.base))
            self.assertEqual(self.reutilizables(copia), self.unidades)

    def test_otra_firma_de_codigo_olvida_todos_los_veredictos(self) -> None:
        """Lo que auditó otro código no vale: con otra firma se audita todo de nuevo."""
        with veredictos.memoria():
            self.assertIsNone(veredicto(self.base))
            self.assertEqual(veredictos.recuento(), (len(self.unidades), 0))
            with patch.object(admision, "firma_codigo", return_value={"otro": "0" * 64}):
                self.assertFalse(self.reutilizables(self.base))
                self.assertIsNone(veredicto(self.base))
            self.assertEqual(veredictos.recuento()[0], 2 * len(self.unidades))

    def test_lo_que_se_comprueba_fuera_de_la_memoria_se_sigue_detectando(self) -> None:
        """Cambios de decisión, identidades y destinos nativos se leen en cada instantánea, con memoria o sin ella."""
        cambio = self.filas("cambios_decision_vigencia")[0]
        unidad = self.filas("unidades_vigencia")[0]
        for nombre, sentencia, parametros in (
            (
                "cambio",
                "UPDATE cambios_decision_vigencia SET evaluacion_id=evaluacion_id+1000 WHERE id=?",
                (cambio["id"],),
            ),
            ("identidad", "UPDATE unidades_vigencia SET entidad_id='otra' WHERE clave=?", (unidad["clave"],)),
            ("identidad borrada", "DELETE FROM unidades_vigencia WHERE clave=?", (unidad["clave"],)),
            ("destino nativo", "DELETE FROM ediciones WHERE id='programa-1'", ()),
            ("cuerpo nativo", "UPDATE programas SET huella=? WHERE id='programa-1'", ("0" * 64,)),
        ):
            with self.subTest(alteracion=nombre):
                self.contrastar(self.alterada(sentencia, parametros), set())


class VidaDeLaMemoria(CatalogoConHistoria):
    """La memoria ahorra trabajo sin alteraciones, no recuerda rechazos, se puede apagar y no sale del proceso."""

    def auditorias_reales(self, base: Path) -> list[str]:
        """Audita y anota qué unidades se auditan de verdad.

        Returns:
            Las unidades cuyas observaciones se han leído y verificado.
        """
        real = almacen.observaciones_verificadas
        with patch.object(almacen, "observaciones_verificadas", side_effect=real) as lectura:
            self.assertIsNone(veredicto(base))
        return [llamada.args[1] for llamada in lectura.call_args_list]

    def test_sin_alteraciones_la_segunda_auditoria_no_repite_ninguna_unidad(self) -> None:
        """El mismo catálogo auditado dos veces en una composición solo se audita unidad a unidad la primera."""
        with veredictos.memoria():
            self.assertEqual(sorted(self.auditorias_reales(self.base)), sorted(self.unidades))
            self.assertEqual(self.auditorias_reales(self.base), [])
            self.assertEqual(veredictos.recuento(), (len(self.unidades), len(self.unidades)))

    def test_una_evaluacion_nueva_solo_repite_la_auditoria_de_su_unidad(self) -> None:
        """Tras registrar otro corte de una unidad, la siguiente auditoría solo vuelve a auditar esa unidad."""
        with veredictos.memoria():
            self.auditorias_reales(self.base)
            corte = (datetime(2026, 10, 22, 10, tzinfo=UTC) + timedelta(days=CORTES)).isoformat()
            registro.registrar_unidad(self.base, replace(self.caso.solicitud(), ahora=corte))
            self.assertEqual(self.auditorias_reales(self.base), ['["recurso","programa-1"]'])
            self.assertEqual(self.auditorias_reales(self.base), [])

    def test_las_mismas_filas_en_otro_orden_fisico_dan_el_mismo_veredicto(self) -> None:
        """Borrar y reinsertar las mismas filas, como mucho, obliga a auditar de nuevo; nunca cambia el veredicto."""
        copia = self.base.with_name("reordenada.sqlite")
        shutil.copyfile(self.base, copia)
        with sqlite3.connect(copia) as conexion:
            conexion.execute("CREATE TEMP TABLE copia AS SELECT * FROM observaciones_vigencia ORDER BY rowid DESC")
            conexion.execute("DELETE FROM observaciones_vigencia")
            conexion.execute("INSERT INTO observaciones_vigencia SELECT * FROM copia")
        with veredictos.memoria():
            self.assertIsNone(veredicto(self.base))
            self.assertIsNone(veredicto(copia))

    def test_sin_memoria_activa_cada_auditoria_lo_audita_todo(self) -> None:
        """Fuera de una composición no se recuerda nada entre auditorías."""
        for _ in range(2):
            self.assertEqual(sorted(self.auditorias_reales(self.base)), sorted(self.unidades))
        self.assertEqual(veredictos.recuento(), (0, 0))

    def test_el_interruptor_desactiva_la_memoria(self) -> None:
        """Con FARO_COMPOSICION_SIN_MEMORIA=si la composición de contraste lo audita todo cada vez."""
        with patch.dict(os.environ, {veredictos.VARIABLE: veredictos.SI}), veredictos.memoria():
            for _ in range(2):
                self.assertEqual(sorted(self.auditorias_reales(self.base)), sorted(self.unidades))
            self.assertEqual(veredictos.recuento(), (0, 0))

    def test_un_interruptor_mal_escrito_no_se_ignora(self) -> None:
        """Un valor distinto de «si» detiene la composición en lugar de decidir por su cuenta."""
        with (
            patch.dict(os.environ, {veredictos.VARIABLE: "no"}),
            self.assertRaisesRegex(ValueError, veredictos.VARIABLE),
            veredictos.memoria(),
        ):
            self.fail("la memoria no debía activarse")

    def test_un_rechazo_no_se_recuerda(self) -> None:
        """La unidad rechazada se audita y se rechaza otra vez; la memoria solo guarda veredictos favorables."""
        observacion = self.filas("observaciones_vigencia")[0]
        copia = self.alterada(
            "UPDATE observaciones_vigencia SET huella=? WHERE rowid=?", ("0" * 64, observacion["_fila"])
        )
        with veredictos.memoria():
            primero = veredicto(copia)
            self.assertIsNotNone(primero)
            self.assertEqual(veredicto(copia), primero)
            self.assertNotIn(observacion["unidad_clave"], self.reutilizables(copia))

    def test_la_memoria_se_descarta_al_terminar_y_no_escribe_en_disco(self) -> None:
        """Al salir de la composición no queda nada recordado ni ningún archivo nuevo junto al catálogo."""
        antes = sorted(p.name for p in self.base.parent.iterdir())
        with veredictos.memoria():
            self.assertIsNone(veredicto(self.base))
            self.assertEqual(self.reutilizables(self.base), self.unidades)
        self.assertEqual(veredictos.recuento(), (0, 0))
        self.assertEqual(len(self.auditorias_reales(self.base)), len(self.unidades))
        self.assertEqual(sorted(p.name for p in self.base.parent.iterdir()), antes)


if __name__ == "__main__":
    unittest.main()
