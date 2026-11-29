"""Una composición cortada a medias se retoma sin repetir sus tramos y termina con el mismo almacén.

Dos composiciones de las mismas entradas no dejan los mismos bytes: el almacén anota la hora real en que registró cada
ejecución y cada evaluación (`importado_utc`, `registrado_utc`) y una huella física que la incluye. La igualdad se
comprueba por eso fila a fila, sin esas tres columnas, y con el catálogo del recibo sin las huellas de los bytes de la
instantánea, que es lo mismo que excluye el ensayo con datos grabados (`huellas_del_ensayo`: un instante dice cuándo
se ejecutó, no qué produjo). Cada prueba compara antes dos composiciones enteras con esa misma regla: lo que excluye es
lo que ya difiere sin ningún corte.
"""

import json
import os
import shutil
import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import patch

from plataforma_datos.comun.nucleo import FormatoInesperado
from plataforma_datos.cursos import almacen_catalogo as almacen
from plataforma_datos.cursos import componer_catalogo as componer
from plataforma_datos.cursos import integridad_de_tramos as integridad
from plataforma_datos.cursos import operacion_fuente as fuente
from plataforma_datos.cursos import tramos_de_composicion as tramos
from plataforma_datos.cursos import veredictos_vigencia
from plataforma_datos.cursos.panel_catalogo import crear as catalogo_del_recibo
from plataforma_datos.cursos.pruebas import test_retencion_composicion as base
from plataforma_datos.orquestacion import fallo_del_paso
from plataforma_datos.orquestacion.huellas_del_ensayo import sin_horas
from plataforma_datos.orquestacion.sustitucion import huellas_del_arbol

CORTE = base.SIGUIENTE
ACADEMY = f"{base.ACADEMY}:{tramos.VALIDADO}"
PENDIENTE_DE_BARCELONA = f"{base.BARCELONA}:{tramos.PENDIENTE}"
VIGENTE_DE_BARCELONA = f"{base.BARCELONA}:{tramos.VALIDADO}"
# La hora real del registro y la huella que la incluye: difieren entre dos composiciones enteras de lo mismo.
HORA_REAL = frozenset({"importado_utc", "registrado_utc", "huella_fisica"})
# Las huellas de los bytes de la instantánea en el catálogo del recibo, que llevan dentro esa hora real.
BYTES_DE_LA_INSTANTANEA = frozenset({"admisionSha256", "revision", "snapshotSha256"})


def contenido(raiz: Path) -> dict[str, list[tuple]]:
    """Todas las filas de todas las tablas del almacén de una instalación, sin la hora real de su registro.

    Returns:
        Por tabla, sus filas ordenadas, cada una con sus columnas y valores.
    """
    base_de_datos = (raiz / almacen.RUTA / "catalogo.sqlite3").as_uri() + "?mode=ro"
    with closing(sqlite3.connect(base_de_datos, uri=True)) as conexion:
        conexion.row_factory = sqlite3.Row
        tablas = conexion.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        ).fetchall()
        return {
            tabla: sorted(
                (
                    tuple((columna, valor) for columna, valor in dict(fila).items() if columna not in HORA_REAL)
                    for fila in conexion.execute(f'SELECT * FROM "{tabla}"')
                ),
                key=repr,
            )
            for (tabla,) in tablas
        }


def importaciones(raiz: Path) -> dict[str, list[str]]:
    """La hora real de importación de cada ejecución registrada en el almacén, por la fuente de su lote.

    Returns:
        Por fuente (lo que precede a los dos puntos de `fuente_lote`), sus horas de importación.
    """
    base_de_datos = (raiz / almacen.RUTA / "catalogo.sqlite3").as_uri() + "?mode=ro"
    registros: dict[str, list[str]] = {}
    with closing(sqlite3.connect(base_de_datos, uri=True)) as conexion:
        for lote, importado in conexion.execute("SELECT fuente_lote, importado_utc FROM ejecuciones"):
            registros.setdefault(lote.split(":")[0], []).append(importado)
    return registros


def recibo(raiz: Path) -> dict:
    """El catálogo que llevaría el recibo del candidato, sin horas ni huellas de los bytes de la instantánea.

    Returns:
        La proyección privada del catálogo, comparable entre dos composiciones.
    """
    catalogo = sin_horas(catalogo_del_recibo(raiz, corte_utc=CORTE))
    return {campo: valor for campo, valor in catalogo.items() if campo not in BYTES_DE_LA_INSTANTANEA}


class CorteDeLaComposicion(Exception):
    """El corte simulado: ni la composición ni sus tramos lo esperan."""


class TramosDeLaComposicion(unittest.TestCase):
    """SQLite, admisión y aplicación reales: Academy con conjunto nuevo y el Cibernàrium con un pendiente y otro."""

    def setUp(self) -> None:
        """Deja una instalación con dos fuentes por aplicar y tres copias iguales de ella."""
        self.caso = base.RetencionEnLaComposicion()
        self.caso.setUp()
        self.addCleanup(self.caso.doCleanups)
        self.caso._paquete(self.caso.raiz, nuevo=False)
        componer.componer(raiz=self.caso.raiz, corte_utc=base.CORTE)
        self.caso._admitir_barcelona(alta=True, hora="22:10")
        self.caso._admitir_barcelona(alta=False, hora="22:12")
        self.caso.academy.ciclo()
        self.assertEqual(len(fuente.leer_pendientes(base.BARCELONA, self.caso.raiz)), 1)
        self.trabajo = self.caso.barcelona.raiz / "tramos"
        self.trabajo.mkdir()
        self.addCleanup(shutil.rmtree, self.trabajo, ignore_errors=True)
        self.carpeta = (self.trabajo / "tramos-de-composicion").resolve()
        self.carpeta.mkdir()

    def _copia(self, nombre: str) -> Path:
        destino = self.trabajo / nombre
        shutil.copytree(self.caso.raiz, destino)
        return destino

    def _componer(self, raiz: Path, *, con_tramos: bool, cortar_en: int | None = None) -> dict[str, int]:
        """Compone contando las aplicaciones reales de cada fuente; `cortar_en` corta la del Cibernàrium en esa vez.

        Returns:
            Cuántas veces se aplicó de verdad cada fuente.
        """
        veces = {"academy": 0, "cibernarium": 0}
        academy, cibernarium = componer._aplicar_academy, componer._aplicar_cibernarium

        def aplicar_academy(*argumentos: object, **opciones: object) -> Path:
            veces["academy"] += 1
            return academy(*argumentos, **opciones)

        def aplicar_cibernarium(*argumentos: object, **opciones: object) -> Path:
            veces["cibernarium"] += 1
            if veces["cibernarium"] == cortar_en:
                raise CorteDeLaComposicion
            return cibernarium(*argumentos, **opciones)

        entorno = {tramos.VARIABLE: str(self.carpeta)} if con_tramos else {}
        with (
            patch.dict(os.environ, entorno),
            patch.object(componer, "_aplicar_academy", aplicar_academy),
            patch.object(componer, "_aplicar_cibernarium", aplicar_cibernarium),
        ):
            if not con_tramos:
                os.environ.pop(tramos.VARIABLE, None)
            componer.componer(raiz=raiz, corte_utc=CORTE)
        return veces

    def test_la_composicion_cortada_se_retoma_sin_repetir_tramos_y_da_el_mismo_almacen(self) -> None:
        """El segundo ciclo solo aplica lo que faltaba y su almacén es, fila a fila, el de un ciclo sin cortes."""
        entero, otro_entero, cortado, retomado = (
            self._copia(nombre) for nombre in ("entero", "otro-entero", "cortado", "retomado")
        )
        partida = huellas_del_arbol(cortado / almacen.RUTA)
        sin_componer = contenido(cortado)
        self.assertEqual(self._componer(entero, con_tramos=False), {"academy": 1, "cibernarium": 2})
        # La regla de comparación no es vacía: iguala dos composiciones enteras y distingue la base sin componer.
        self._componer(otro_entero, con_tramos=False)
        self.assertEqual(contenido(otro_entero), contenido(entero))
        self.assertEqual(recibo(otro_entero), recibo(entero))
        self.assertNotEqual(contenido(entero), sin_componer)

        with self.assertRaises(CorteDeLaComposicion):
            self._componer(cortado, con_tramos=True, cortar_en=2)
        # El corte no instala nada: la base sigue como estaba y lo aplicado queda fuera del área, con su fila.
        self.assertEqual(huellas_del_arbol(cortado / almacen.RUTA), partida)
        filas = {f"{fila['fuente']}:{fila['tipo']}": fila for fila in tramos.leer_tabla(self.carpeta)}
        self.assertLessEqual({ACADEMY, PENDIENTE_DE_BARCELONA}, set(filas))
        self.assertNotIn(VIGENTE_DE_BARCELONA, filas)
        for clave in (ACADEMY, PENDIENTE_DE_BARCELONA):
            guardado = self.carpeta / filas[clave]["carpeta"]
            self.assertEqual(tramos.identidad(guardado), filas[clave]["hasta"])
        self.assertEqual(filas[PENDIENTE_DE_BARCELONA]["desde"], filas[ACADEMY]["hasta"])

        reanudado_en = datetime.now(UTC).isoformat()
        veces = self._componer(retomado, con_tramos=True)
        self.assertEqual(veces, {"academy": 0, "cibernarium": 1})
        # Lo retomado conserva la hora real en que se registró en el ciclo cortado; solo lo aplicado ahora es de ahora.
        registros = importaciones(retomado)
        self.assertTrue(registros["claude_academy"])
        self.assertLess(max(registros["claude_academy"]), reanudado_en)
        self.assertGreater(max(registros["cibernarium"]), reanudado_en)
        self.assertLess(min(registros["cibernarium"]), reanudado_en)
        uso = json.loads((self.carpeta / tramos.USO).read_bytes())
        self.assertLessEqual({ACADEMY, PENDIENTE_DE_BARCELONA}, set(uso["retomados"]))
        self.assertIn(VIGENTE_DE_BARCELONA, uso["aplicados"])
        self.assertNotIn(ACADEMY, uso["aplicados"])
        self.assertEqual(contenido(retomado), contenido(entero))
        self.assertEqual(recibo(retomado), recibo(entero))
        self.assertNotEqual(contenido(retomado), sin_componer)

    def test_un_tramo_guardado_que_no_es_el_anotado_o_de_otra_base_se_aplica_de_nuevo(self) -> None:
        """Un resultado alterado no se usa, y una tabla de otro almacén de partida no acredita nada."""
        entero, cortado, alterado = (self._copia(nombre) for nombre in ("entero", "cortado", "alterado"))
        self._componer(entero, con_tramos=False)
        with self.assertRaises(CorteDeLaComposicion):
            self._componer(cortado, con_tramos=True, cortar_en=2)
        filas = {f"{fila['fuente']}:{fila['tipo']}": fila for fila in tramos.leer_tabla(self.carpeta)}
        control = self.carpeta / filas[PENDIENTE_DE_BARCELONA]["carpeta"] / almacen.CONTROL
        control.write_bytes(control.read_bytes() + b" ")
        # El pendiente del Cibernàrium no conserva su identidad: se retoma hasta Academy y lo demás se aplica.
        self.assertEqual(self._componer(alterado, con_tramos=True), {"academy": 0, "cibernarium": 2})
        self.assertEqual(contenido(alterado), contenido(entero))

        # Con su control intacto pero la base de datos cambiada, la admisión lo rechaza: tampoco se usa ni rompe nada.
        # El pendiente anterior ya no conserva su resultado, así que el Cibernàrium se aplica entero desde su partida.
        filas = {f"{fila['fuente']}:{fila['tipo']}": fila for fila in tramos.leer_tabla(self.carpeta)}
        base_de_datos = self.carpeta / filas[VIGENTE_DE_BARCELONA]["carpeta"] / "catalogo.sqlite3"
        base_de_datos.write_bytes(base_de_datos.read_bytes() + b"\0")
        readmitido = self._copia("readmitido")
        self.assertEqual(self._componer(readmitido, con_tramos=True), {"academy": 0, "cibernarium": 2})
        self.assertEqual(contenido(readmitido), contenido(entero))

        # Sobre el almacén ya compuesto (otra base), la tabla anterior no acredita ningún tramo de Academy.
        otra_base = self._copia("otra-base")
        shutil.rmtree(otra_base / almacen.RUTA)
        shutil.copytree(entero / almacen.RUTA, otra_base / almacen.RUTA)
        self._componer(otra_base, con_tramos=True)
        uso = json.loads((self.carpeta / tramos.USO).read_bytes())
        self.assertEqual(uso["retomados"], [])

    def _fallo(self, raiz: Path, *, con_tramos: bool) -> tuple[str, str, str | None, int] | None:
        """Compone y, si la composición falla, dice cómo: la clase del error, su mensaje, su tramo y las aplicaciones.

        Returns:
            Lo que distingue un fallo de otro, o None si la composición terminó.
        """
        academy = componer._aplicar_academy
        veces = []

        def aplicar_academy(*argumentos: object, **opciones: object) -> Path:
            veces.append(1)
            return academy(*argumentos, **opciones)

        try:
            with patch.object(componer, "_aplicar_academy", aplicar_academy):
                self._componer(raiz, con_tramos=con_tramos)
        except Exception as error:
            # La prueba compara el fallo, sea el que sea.
            return type(error).__name__, str(error), getattr(error, fallo_del_paso._TRAMO_DEL_ERROR, None), len(veces)
        return None

    def _alterar_un_original(self, raiz: Path) -> None:
        original, _, validado = fuente.rutas_de_la_fuente(base.ACADEMY, raiz)
        conjunto = json.loads((validado / f"{base.ACADEMY}.json").read_bytes())
        citado = original / next(integridad.referencias(conjunto))["archivo"]
        citado.write_bytes(citado.read_bytes() + b" ")

    def _alterar_el_informe(self, raiz: Path) -> None:
        _, _, validado = fuente.rutas_de_la_fuente(base.ACADEMY, raiz)
        informe = json.loads((validado / "validacion.json").read_bytes())
        informe["conjunto_sha256"] = "0" * 64
        (validado / "validacion.json").write_text(json.dumps(informe), encoding="utf-8")

    def _alterar_la_procedencia(self, raiz: Path) -> None:
        _, _, validado = fuente.rutas_de_la_fuente(base.ACADEMY, raiz)
        procedencia = validado / "procedencia-admitida.json"
        procedencia.write_bytes(procedencia.read_bytes() + b" ")

    def test_un_original_o_una_admision_alterados_fallan_igual_con_el_tramo_guardado_que_sin_el(self) -> None:
        """Un tramo con fila no se da por hecho sin las comprobaciones de su aplicación: la alteración no pasa."""
        cortado = self._copia("cortado")
        with self.assertRaises(CorteDeLaComposicion):
            self._componer(cortado, con_tramos=True, cortar_en=2)
        tabla = (self.carpeta / tramos.TABLA).read_bytes()
        self.assertIn(ACADEMY, {f"{fila['fuente']}:{fila['tipo']}" for fila in tramos.leer_tabla(self.carpeta)})
        alteraciones = (self._alterar_un_original, self._alterar_el_informe, self._alterar_la_procedencia)
        for numero, alterar in enumerate(alteraciones):
            with self.subTest(alteracion=alterar.__name__):
                sin_tramos, con_tramos = self._copia(f"sin-tramos-{numero}"), self._copia(f"con-tramos-{numero}")
                alterar(sin_tramos)
                alterar(con_tramos)
                esperado = self._fallo(sin_tramos, con_tramos=False)
                # Sin punto de retorno la alteración detiene la composición al aplicar Academy.
                self.assertIsNotNone(esperado)
                self.assertEqual(esperado[0], FormatoInesperado.__name__)
                self.assertEqual(esperado[2:], (base.ACADEMY, 1))
                # Con el tramo de Academy guardado, el mismo error, en el mismo tramo y tras intentar aplicarlo.
                self.assertEqual(self._fallo(con_tramos, con_tramos=True), esperado)
                self.assertEqual((self.carpeta / tramos.TABLA).read_bytes(), tabla)
        # Sin alteración, el mismo tramo guardado sí se retoma: lo que lo impedía era la alteración.
        self.assertEqual(self._componer(self._copia("intacto"), con_tramos=True), {"academy": 0, "cibernarium": 1})

    def test_la_composicion_de_contraste_no_usa_la_carpeta_de_los_tramos(self) -> None:
        """Con `FARO_COMPOSICION_SIN_MEMORIA` se aplica todo: ni se retoma lo guardado ni se guarda nada."""
        cortado, contraste = self._copia("cortado"), self._copia("contraste")
        with self.assertRaises(CorteDeLaComposicion):
            self._componer(cortado, con_tramos=True, cortar_en=2)
        guardado = sorted(ruta.name for ruta in self.carpeta.iterdir())
        tabla = (self.carpeta / tramos.TABLA).read_bytes()
        with patch.dict(os.environ, {tramos.VARIABLE: str(self.carpeta)}):
            self.assertEqual(tramos.Tramos.del_entorno().carpeta, self.carpeta)
            with patch.dict(os.environ, {veredictos_vigencia.VARIABLE: veredictos_vigencia.SI}):
                self.assertIsNone(tramos.Tramos.del_entorno().carpeta)
                self.assertEqual(tramos.Tramos.del_entorno().filas, [])
        with patch.dict(os.environ, {veredictos_vigencia.VARIABLE: veredictos_vigencia.SI}):
            self.assertEqual(self._componer(contraste, con_tramos=True), {"academy": 1, "cibernarium": 2})
        self.assertEqual(sorted(ruta.name for ruta in self.carpeta.iterdir()), guardado)
        self.assertEqual((self.carpeta / tramos.TABLA).read_bytes(), tabla)

    def test_sin_la_carpeta_del_supervisor_no_se_guarda_ni_se_retoma_nada(self) -> None:
        """Una ejecución sin la variable compone como siempre y no deja nada fuera del área."""
        entero = self._copia("entero")
        self.assertEqual(self._componer(entero, con_tramos=False), {"academy": 1, "cibernarium": 2})
        self.assertEqual(list(self.carpeta.iterdir()), [])


class IntegridadDeUnTramo(unittest.TestCase):
    """El cotejo de los originales que cita un conjunto y la firma del conjunto vigente, sin componer."""

    def setUp(self) -> None:
        """Una carpeta de originales con un archivo citado por su huella."""
        temporal = tempfile.TemporaryDirectory()
        self.addCleanup(temporal.cleanup)
        self.original = Path(temporal.name).resolve() / "originales"
        self.original.mkdir()
        (self.original / "cuerpo.html").write_bytes(b"cuerpo")
        self.cita = {"archivo": "cuerpo.html", "sha256": tramos._sha(b"cuerpo")}
        self.conjunto = {"recepciones": [{"cuerpo": self.cita, "leccion": {"recibo": self.cita}}], "indice": None}

    def test_coteja_cada_original_citado_a_cualquier_profundidad(self) -> None:
        """Un original alterado, ausente, enlazado o fuera de la carpeta no pasa; el íntegro, sí."""
        self.assertEqual(list(integridad.referencias(self.conjunto)), [self.cita, self.cita])
        integridad.cotejar_originales(base.ACADEMY, self.original, self.conjunto)
        fuera = self.original.parent / "fuera.html"
        fuera.write_bytes(b"cuerpo")
        for nombre in ("../fuera.html", str(fuera), "ausente.html"):
            citado = {"pendientes": [{"intento": {**self.cita, "archivo": nombre}}]}
            with self.subTest(archivo=nombre), self.assertRaises((ValueError, OSError, FormatoInesperado)):
                integridad.cotejar_originales(base.ACADEMY, self.original, citado)
        (self.original / "enlace.html").symlink_to(fuera)
        with self.assertRaises((ValueError, OSError, FormatoInesperado)):
            integridad.cotejar_originales(
                base.ACADEMY, self.original, {"cuerpo": {**self.cita, "archivo": "enlace.html"}}
            )
        (self.original / "cuerpo.html").write_bytes(b"cuerpo ")
        with self.assertRaises(FormatoInesperado):
            integridad.cotejar_originales(base.ACADEMY, self.original, self.conjunto)

    def test_la_firma_del_vigente_cambia_con_el_conjunto_su_informe_o_su_procedencia(self) -> None:
        """Un byte distinto en cualquiera de los tres archivos es otro conjunto: la fila anterior no lo acredita."""
        validado = self.original.parent / "validados"
        validado.mkdir()
        self.assertEqual(tramos.firma_del_vigente(validado, base.ACADEMY), tramos.SIN_CONJUNTO)
        nombres = (f"{base.ACADEMY}.json", *tramos.ARCHIVOS_DE_LA_ADMISION)
        for nombre in nombres:
            (validado / nombre).write_bytes(b"{}")
        firmas = {tramos.firma_del_vigente(validado, base.ACADEMY)}
        for nombre in nombres:
            (validado / nombre).write_bytes(b"{} ")
            firmas.add(tramos.firma_del_vigente(validado, base.ACADEMY))
            (validado / nombre).write_bytes(b"{}")
        self.assertEqual(len(firmas), 4)
        self.assertNotIn(tramos.SIN_CONJUNTO, firmas)


if __name__ == "__main__":
    unittest.main()
