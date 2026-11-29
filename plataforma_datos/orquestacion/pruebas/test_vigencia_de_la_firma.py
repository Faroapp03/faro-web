"""La vigencia del certificado de la clave diaria: estados cerrados, sus umbrales exactos y lo que no se puede leer."""

import base64
import contextlib
import io
import json
import os
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import Mock, patch

from plataforma_datos.orquestacion import diario_mantenimiento as diario
from plataforma_datos.orquestacion import ejecutar_mantenimiento as cli
from plataforma_datos.orquestacion import resumen_diario
from plataforma_datos.orquestacion import vigencia_de_la_firma as vigencia

AHORA = datetime(2026, 11, 29, 12, 0, tzinfo=UTC)
# Un código cuya web no lleva raíz de firmas: una carpeta que no tiene su archivo de claves.
SIN_RAIZ = Path(tempfile.gettempdir()) / "faro-codigo-sin-raiz-de-firmas"


def clave(caduca: str, **otros: object) -> str:
    """La variable FARO_FIRMA_DIARIA con un certificado que caduca en `caduca`; no lleva ninguna clave.

    Returns:
        El JSON de la variable, con la forma que escribe el generador de claves.
    """
    contenido = json.dumps({"formato": 1, "claves": [], "valida_desde": "2026-01-01T00:00:00Z", "caduca": caduca})
    sobre = {"tipo": "prueba", "contenido": base64.b64encode(contenido.encode()).decode(), "firmas": []}
    return json.dumps({"formato": 1, "claves": [], "certificado": sobre, **otros})


def dentro_de(**plazo: float) -> str:
    """La fecha, como la escribe el generador, a ese plazo de AHORA.

    Returns:
        La fecha en ISO 8601, en UTC y terminada en Z.
    """
    return (AHORA + timedelta(**plazo)).strftime("%Y-%m-%dT%H:%M:%SZ")


class VigenciaDeLaFirmaTest(unittest.TestCase):
    """Estados cerrados y umbrales de lo que le queda al certificado de la clave diaria."""

    def estado(self, variable: str) -> tuple[str, int | None]:
        """El estado y los días de un entorno que solo trae esa variable.

        Returns:
            La pareja que devuelve `vigencia`.
        """
        return tuple(vigencia.vigencia({vigencia.VARIABLE: variable}, AHORA))

    def test_los_umbrales_son_sesenta_treinta_y_siete_dias_y_los_estados_son_los_de_la_lista(self) -> None:
        """Preaviso con menos de 60 días, aviso con 30 o menos, alarma con 7 o menos, caducada cuando no queda nada."""
        casos = (
            (dentro_de(days=365), (vigencia.VIGENTE, 365)),
            (dentro_de(days=60), (vigencia.VIGENTE, 60)),
            (dentro_de(days=59, hours=23), (vigencia.PREAVISO, 59)),
            (dentro_de(days=31), (vigencia.PREAVISO, 31)),
            (dentro_de(days=30, hours=23), (vigencia.AVISO, 30)),
            (dentro_de(days=30), (vigencia.AVISO, 30)),
            (dentro_de(days=8), (vigencia.AVISO, 8)),
            (dentro_de(days=7, hours=23), (vigencia.ALARMA, 7)),
            (dentro_de(days=7), (vigencia.ALARMA, 7)),
            (dentro_de(days=1), (vigencia.ALARMA, 1)),
            (dentro_de(hours=5), (vigencia.ALARMA, 0)),
            (dentro_de(seconds=0), (vigencia.CADUCADA, 0)),
            (dentro_de(days=-2), (vigencia.CADUCADA, -2)),
        )
        for caduca, esperado in casos:
            with self.subTest(caduca=caduca):
                self.assertEqual(self.estado(clave(caduca)), esperado)
                self.assertIn(esperado[0], vigencia.ESTADOS)
        self.assertEqual((vigencia.DIAS_DE_PREAVISO, vigencia.DIAS_DE_AVISO, vigencia.DIAS_DE_ALARMA), (60, 30, 7))

    def test_la_raiz_de_la_web_se_lee_de_la_declaracion_de_su_archivo(self) -> None:
        """Con alguna clave en CLAVES_RAIZ la web exige firma; vacía, sin archivo o con otra forma, no se afirma."""
        with tempfile.TemporaryDirectory() as temporal:
            codigo = Path(temporal)
            self.assertFalse(vigencia.lleva_raiz(codigo))
            archivo = codigo / vigencia.CLAVES_DE_LA_WEB
            archivo.parent.mkdir(parents=True)
            casos = (
                ("export const CLAVES_RAIZ = [];\n", False),
                ("export const CLAVES_RAIZ = [\n];\n", False),
                ('// raíz\nexport const CLAVES_RAIZ = [\n  { algoritmo: "ed25519", id: "a" },\n];\n', True),
                ("export const CLAVES_RAIZ = Object.freeze([]);\n", False),
            )
            for texto, esperado in casos:
                with self.subTest(texto=texto):
                    archivo.write_text(texto, encoding="utf-8")
                    self.assertEqual(vigencia.lleva_raiz(codigo), esperado)
        # La de este repositorio: la raíz real está en las fuentes.
        self.assertTrue(vigencia.lleva_raiz(Path(__file__).resolve().parents[3]))

    def test_sin_clave_y_con_raiz_el_ciclo_falla_antes_de_abrir_el_almacen_y_dice_que_falta(self) -> None:
        """Con la raíz en la web y sin la clave diaria, `ejecutar` no llega a restaurar la base ni a descargar."""
        with tempfile.TemporaryDirectory() as temporal:
            codigo = Path(temporal)
            archivo = codigo / vigencia.CLAVES_DE_LA_WEB
            archivo.parent.mkdir(parents=True)
            archivo.write_text('export const CLAVES_RAIZ = [\n  { id: "a" },\n];\n', encoding="utf-8")
            argumentos = Mock(accion="ejecutar", registro=None, checkout=codigo)
            with (
                patch.object(cli, "configuracion_ejecucion"),
                patch.object(cli, "configuracion_privada"),
                patch.object(cli, "AlmacenS3") as almacen,
                patch.object(cli, "_operar") as operar,
                self.assertRaises(vigencia.FaltaLaClaveDiaria) as fallo,
            ):
                cli._ejecutar(argumentos, {vigencia.VARIABLE: " "})
            almacen.assert_not_called()
            operar.assert_not_called()
            self.assertRegex(str(fallo.exception), r"^Falta FARO_FIRMA_DIARIA: .*raíz de las firmas.*antes de descarg")
            self.assertNotIn(temporal, str(fallo.exception))
            # La orden lo imprime tal cual por la salida de errores y termina con error: no es el mensaje genérico.
            salida = io.StringIO()
            with (
                patch.object(cli, "_ejecutar", side_effect=vigencia.FaltaLaClaveDiaria),
                patch.object(cli.diario, "abrir"),
                contextlib.redirect_stderr(salida),
            ):
                self.assertEqual(cli.main(["ejecutar", temporal, temporal]), 1)
            self.assertIn("Falta FARO_FIRMA_DIARIA", salida.getvalue())
            # Con la raíz y con clave, o sin raíz y sin clave, el ciclo sigue.
            archivo.write_text("export const CLAVES_RAIZ = [];\n", encoding="utf-8")
            self.assertIsNone(cli._firma_del_ciclo({}, codigo))

    def test_sin_clave_no_hay_nada_que_medir(self) -> None:
        """Sin la variable, o vacía, el estado es sin-clave: el ciclo no firma nada."""
        for entorno in ({}, {vigencia.VARIABLE: ""}, {vigencia.VARIABLE: "  \n"}, {"FARO_FIRMA_MCP_CLAVES": "[]"}):
            with self.subTest(entorno=entorno):
                self.assertEqual(tuple(vigencia.vigencia(entorno, AHORA)), (vigencia.SIN_CLAVE, None))

    def test_una_clave_que_no_se_puede_leer_es_ilegible_y_no_inventa_dias(self) -> None:
        """Lo que no tiene la forma de la clave diaria, o una fecha sin zona, no da días."""
        sin_zona = clave("2027-01-01T00:00:00")
        roto = json.dumps({"formato": 1, "certificado": {"contenido": "no es base64 !!"}})
        sin_fecha = json.dumps({"certificado": {"contenido": base64.b64encode(b"{}").decode()}})
        lista = json.dumps({"certificado": {"contenido": base64.b64encode(b"[]").decode()}})
        for variable in ("{", "[]", "{}", '{"certificado":7}', roto, sin_fecha, lista, sin_zona, clave("mañana")):
            with self.subTest(variable=variable[:40]):
                self.assertEqual(self.estado(variable), (vigencia.ILEGIBLE, None))

    def test_la_fecha_se_lee_con_su_zona_y_no_depende_de_lo_demas_de_la_variable(self) -> None:
        """La caducidad se compara como instante, sea cual sea su zona horaria."""
        self.assertEqual(self.estado(clave("2026-12-09T13:00:00+01:00")), (vigencia.AVISO, 10))
        self.assertEqual(self.estado(clave(dentro_de(days=90), otro="campo")), (vigencia.VIGENTE, 90))


class FirmaEnElCicloTest(unittest.TestCase):
    """El supervisor anota la vigencia en el diario y deja pasar a su salida pública solo el estado."""

    def setUp(self) -> None:
        """Un registro en una carpeta temporal y una clave a la que le quedan veinte días de hoy."""
        self.registro = Path(self.enterContext(tempfile.TemporaryDirectory(prefix="firma del ciclo "))) / "c.jsonl"
        caduca = (datetime.now(UTC) + timedelta(days=20, hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        self.entorno = {vigencia.VARIABLE: clave(caduca)}
        self.identidad = {"operacion": "ejecutar", "run": "123", "intento": "1"}

    def lineas(self) -> list[dict]:
        """Las líneas del diario escritas hasta ahora.

        Returns:
            Cada línea, ya leída como JSON.
        """
        return [json.loads(linea) for linea in self.registro.read_text(encoding="utf-8").splitlines()]

    def test_el_diario_lleva_el_estado_y_los_dias_y_el_resumen_del_diario_lo_admite(self) -> None:
        """La anotación tiene la forma cerrada del diario: su resumen la conserva sin sus días."""
        with diario.abrir(self.registro, self.identidad, consola=False):
            self.assertEqual(cli._firma_del_ciclo(self.entorno, SIN_RAIZ), vigencia.AVISO)
            self.assertIsNone(cli._firma_del_ciclo({}, SIN_RAIZ))
        (linea,) = self.lineas()
        self.assertEqual((linea["fase"], linea["estado"], linea["dias"]), ("firma-diaria", "aviso", 20))
        texto = self.registro.read_text(encoding="utf-8").splitlines()
        resumen = json.loads(resumen_diario.componer(texto, "ejecutar", "123", "1"))
        self.assertIn("firma-diaria", json.dumps(resumen))
        self.assertNotIn('"dias"', json.dumps(resumen))

    def test_una_clave_ilegible_se_anota_sin_dias_y_sin_fallar(self) -> None:
        """Una variable que no se puede leer no detiene al supervisor: lo dirá la construcción al firmar."""
        with diario.abrir(self.registro, self.identidad, consola=False):
            self.assertEqual(cli._firma_del_ciclo({vigencia.VARIABLE: "{"}, SIN_RAIZ), vigencia.ILEGIBLE)
        (linea,) = self.lineas()
        self.assertEqual((linea["fase"], linea["estado"]), ("firma-diaria", "ilegible"))
        self.assertNotIn("dias", linea)

    def test_la_salida_publica_solo_lleva_el_estado_de_la_lista(self) -> None:
        """Ni los días, ni la fecha, ni un texto libre salen por la salida estándar del supervisor."""
        for estado in vigencia.ESTADOS:
            with self.subTest(estado=estado):
                self.assertEqual(cli.resumen_publico({"version": 1, "firma": estado}), {"version": 1, "firma": estado})
        for valor in ("quedan 5 días", "2027-01-01T00:00:00Z", 5, None, ["aviso"]):
            with self.subTest(valor=valor):
                self.assertEqual(cli.resumen_publico({"version": 1, "firma": valor, "dias": 5}), {"version": 1})

    def test_el_ciclo_con_clave_publica_su_estado_y_sin_clave_no_cambia_nada(self) -> None:
        """Por `_ejecutar`: con la clave en el entorno del supervisor el resumen lleva `firma`; sin ella, no."""
        # Un código sin raíz de firmas: sin clave no hay nada que exigir.
        argumentos = Mock(accion="ejecutar", registro=None, checkout=SIN_RAIZ)
        for entorno, esperado in (
            (self.entorno, {"resultado": "validado", "firma": "aviso"}),
            ({}, {"resultado": "validado"}),
        ):
            with (
                self.subTest(con_clave=bool(entorno)),
                patch.dict(os.environ, {}, clear=True),
                patch.object(cli, "configuracion_ejecucion"),
                patch.object(cli, "configuracion_privada"),
                patch.object(cli, "AlmacenS3"),
                patch.object(cli, "ClienteMantenimientoGitHub"),
                patch.object(cli, "_archivar_registros"),
                patch.object(cli, "_operar", return_value={"resultado": "validado"}),
                contextlib.redirect_stderr(io.StringIO()),
            ):
                self.assertEqual(cli._ejecutar(argumentos, entorno), esperado)
        # Recuperar y activar no construyen: no anotan ni publican la vigencia.
        with (
            patch.object(cli, "configuracion_ejecucion"),
            patch.object(cli, "configuracion_privada"),
            patch.object(cli, "AlmacenS3"),
            patch.object(cli, "ClienteMantenimientoGitHub"),
            patch.object(cli, "_archivar_registros"),
            patch.object(cli, "_operar", return_value={"fase": "confirmada"}),
        ):
            self.assertEqual(cli._ejecutar(Mock(accion="activar", registro=None), self.entorno), {"fase": "confirmada"})


if __name__ == "__main__":
    unittest.main()
