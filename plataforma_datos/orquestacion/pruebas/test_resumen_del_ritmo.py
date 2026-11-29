"""El ritmo de cada servidor y el registro de peticiones llegan al informe del ciclo; a lo público, solo la tabla.

Los registros se escriben a mano en la carpeta de turnos, como los dejaría cada proceso de descarga, y la reunión de
peticiones se sustituye por una que copia lo que encuentra: lo que se comprueba aquí es cuándo se recogen (al cerrar
las descargas, en serie y en paralelo, antes de retirar la carpeta y aunque la ronda falle), qué pasa si no se pueden
leer y qué llega a cada destino.
"""

import io
import json
import os
import tempfile
import threading
import unittest
from collections.abc import Sequence
from contextlib import redirect_stdout
from datetime import UTC, datetime
from pathlib import Path
from unittest import mock

from plataforma_datos.comun.turnos_entre_procesos import VARIABLE as CARPETA_DE_TURNOS
from plataforma_datos.orquestacion import actualizar, descargas_en_paralelo, informe_de_la_actualizacion
from plataforma_datos.orquestacion import resumen_del_ritmo as ritmo
from plataforma_datos.orquestacion.modulos import MODULOS
from plataforma_datos.orquestacion.piezas_de_la_actualizacion import CARPETA_DE_INFORMES, Comparacion

REGISTRO = tuple(modulo for modulo in MODULOS if modulo.id in ("formacion", "consorci", "citilab"))
# Lo que solo puede estar en el registro privado de peticiones: una ruta, una fuente y un paso.
RUTA_PRIVADA = "/api/3/action/datastore_search"
PETICION = {"servidor": "analisi.transparenciacatalunya.cat", "ruta": RUTA_PRIVADA, "fuente": "consorci", "paso": "x"}
BAJA = {
    "peticiones": 61,
    "codigos": {"200": 61},
    "reintentos": 0,
    "esperas": 60,
    "segundos_esperados": 12.9,
    "escalon_minimo_s": 0.2,
    "escalon_final_s": 0.2,
    "protestas": 0,
    "retry_after_s": [],
    "sin_reintento": {},
    "rendido": False,
    "aplazado": False,
}
PROTESTA = {
    **BAJA,
    "peticiones": 9,
    "codigos": {"200": 8, "429": 1},
    "reintentos": 1,
    "esperas": 9,
    "segundos_esperados": 34.5,
    "escalon_minimo_s": 0.3,
    "escalon_final_s": 1.0,
    "protestas": 1,
    "retry_after_s": [30.0],
}
RENDIDO = {
    **BAJA,
    "peticiones": 4,
    "codigos": {"429": 3, "sin-respuesta": 1},
    "reintentos": 2,
    "esperas": 3,
    "segundos_esperados": 6.0,
    "escalon_minimo_s": 0.5,
    "escalon_final_s": 2.0,
    "protestas": 3,
    "retry_after_s": [],
    "sin_reintento": {"rendido": 1, "servidor-aplazado": 5},
    "rendido": True,
    "aplazado": True,
}
SERVIDORES = {"academy.ejemplo.org": BAJA, "datos.ejemplo.cat": PROTESTA, "lento.ejemplo.es": RENDIDO}

# Una ruta privada real de esta máquina, calculada al ejecutar: no debe salir nunca al resumen público.
CASA = str(Path.home())


def reunir_copiando(carpeta: Path, destino: Path) -> dict[str, object]:
    """Hace de `registro_de_peticiones.reunir`: junta las líneas que haya, y falla si la carpeta ya no existe.

    Returns:
        El recuento, con la forma del contrato.
    """
    lineas = [linea for ruta in sorted(carpeta.glob("*.peticiones.jsonl")) for linea in ruta.read_text().splitlines()]
    destino.write_text("".join(linea + "\n" for linea in lineas), encoding="utf-8")
    return {"lineas": len(lineas), "bytes": destino.stat().st_size, "cortado": False, "descartadas": 0}


def interrumpir() -> None:
    """Hace de fuente que rompe la ronda a mitad.

    Raises:
        RuntimeError: Siempre.
    """
    raise RuntimeError("la ronda se interrumpe")


def dejar_registros(carpeta: Path, proceso: int, servidores: dict[str, dict]) -> None:
    """Escribe lo que deja un proceso de descarga en la carpeta de turnos: su ritmo y sus peticiones."""
    (carpeta / f"{proceso}.ritmo.json").write_text(json.dumps(servidores), encoding="utf-8")
    (carpeta / f"{proceso}.peticiones.jsonl").write_text(json.dumps(PETICION) + "\n", encoding="utf-8")


class ConCarpetas(unittest.TestCase):
    """Una carpeta temporal por caso y ninguna ronda pendiente de otra prueba."""

    def setUp(self) -> None:
        """Prepara la carpeta, sustituye la reunión de peticiones y olvida lo pendiente al terminar."""
        temporal = tempfile.TemporaryDirectory()
        self.addCleanup(temporal.cleanup)
        self.base = Path(temporal.name)
        # Los temporales de la ronda (carpeta de turnos y archivo de peticiones) quedan dentro de la del caso.
        self.temporales = self.base / "temporales"
        self.temporales.mkdir()
        parche_de_temporales = mock.patch.object(tempfile, "tempdir", str(self.temporales))
        parche_de_temporales.start()
        self.addCleanup(parche_de_temporales.stop)
        self.addCleanup(ritmo.empezar_descargas)
        ritmo.empezar_descargas()
        parche = mock.patch.object(ritmo, "_reunir_peticiones", side_effect=reunir_copiando)
        self.reunir = parche.start()
        self.addCleanup(parche.stop)


class Saneado(unittest.TestCase):
    """Del resumen solo pasan nombres de host y números."""

    def test_descarta_nombres_que_no_son_un_servidor_y_campos_que_no_son_numeros(self) -> None:
        """Una ruta, una URL, un nombre con espacios o en mayúsculas no son un servidor; un texto no es un número."""
        hostil = {
            "datos.ejemplo.cat": {
                **PROTESTA,
                "ruta": f"{CASA}/secreto",
                "peticiones": 9,
                "reintentos": "muchos",
            },
            f"{CASA}/turnos": BAJA,
            "https://datos.ejemplo.cat/ruta?clave=1": BAJA,
            "datos.ejemplo.cat/ruta": BAJA,
            "Datos.Ejemplo.Cat": BAJA,
            "un servidor": BAJA,
            "sin-forma.ejemplo.org": "texto",
            "sin-peticiones.ejemplo.org": {"codigos": {"200": 1}},
        }
        limpio, descartados = ritmo.sanear(hostil)
        self.assertEqual(list(limpio), ["datos.ejemplo.cat"])
        self.assertEqual(descartados, 7)
        self.assertNotIn("ruta", limpio["datos.ejemplo.cat"])
        self.assertNotIn("reintentos", limpio["datos.ejemplo.cat"])
        self.assertEqual(limpio["datos.ejemplo.cat"]["retry_after_s"], [30.0])

    def test_descarta_codigos_motivos_y_cifras_sin_su_forma(self) -> None:
        """Un código que no es HTTP, un motivo con una ruta, un infinito o un negativo no llegan al resumen."""
        datos = {
            **BAJA,
            "codigos": {"200": 3, "/etc/passwd": 1, "999": 2, "429": "dos"},
            "sin_reintento": {"plazo": 1, f"ver {CASA}": 1},
            "segundos_esperados": float("inf"),
            "escalon_final_s": -1,
            "retry_after_s": [30, "pronto", float("nan"), 5.5],
            "rendido": "sí",
        }
        (limpio,) = ritmo.sanear({"academy.ejemplo.org": datos})[0].values()
        self.assertEqual(limpio["codigos"], {"200": 3})
        self.assertEqual(limpio["sin_reintento"], {"plazo": 1})
        self.assertEqual(limpio["retry_after_s"], [30.0, 5.5])
        for ausente in ("segundos_esperados", "escalon_final_s", "rendido"):
            self.assertNotIn(ausente, limpio)

    def test_acota_los_servidores_y_los_retry_after(self) -> None:
        """Ni una carpeta con miles de registros ni un servidor con miles de protestas inflan el informe."""
        muchos = {f"s{numero}.ejemplo.org": {"peticiones": 1} for numero in range(ritmo.MAX_SERVIDORES + 5)}
        limpio, descartados = ritmo.sanear(muchos)
        self.assertEqual((len(limpio), descartados), (ritmo.MAX_SERVIDORES, 5))
        largo = {"a.ejemplo.org": {"peticiones": 1, "retry_after_s": [1.0] * (ritmo.MAX_RETRY_AFTER + 9)}}
        self.assertEqual(len(ritmo.sanear(largo)[0]["a.ejemplo.org"]["retry_after_s"]), ritmo.MAX_RETRY_AFTER)

    def test_la_tabla_lleva_todo_lo_negociado_y_tolera_un_registro_antiguo(self) -> None:
        """Cada servidor en una fila con sus cifras; un registro sin los campos nuevos deja huecos, no un error."""
        lineas = ritmo.tabla({**SERVIDORES, "viejo.ejemplo.org": {"peticiones": 2, "codigos": {"200": 2}}})
        self.assertEqual(len(lineas), 2 + 4)
        self.assertIn("| academy.ejemplo.org | 61 | 200×61 | 0 | 60 (12.9 s) | 0.2 → 0.2 | 0 | no | no |", lineas)
        self.assertIn(
            "| datos.ejemplo.cat | 9 | 200×8, 429×1 | 1 | 9 (34.5 s) | 0.3 → 1 | 1 (Retry-After: 30 s) | no | no |",
            lineas,
        )
        self.assertIn("| lento.ejemplo.es | 4 | 429×3, sin-respuesta×1 | 2 | 3 (6 s) | 0.5 → 2 | 3 | sí | sí |", lineas)
        self.assertIn("| viejo.ejemplo.org | 2 | 200×2 | — | — (— s) | — → — | — | — | — |", lineas)
        self.assertEqual(ritmo.tabla({}), [])


class AlCerrarLasDescargas(ConCarpetas):
    """El resumen y las peticiones se recogen al cerrar la ronda, en serie y en paralelo, y nunca la tumban."""

    def ronda(self, *, en_paralelo: bool, falla: bool = False, ilegible: bool = False) -> tuple[str, list[str]]:
        """Abre y cierra una ronda de descargas dejando en su carpeta de turnos lo que dejarían sus procesos.

        Returns:
            La carpeta de turnos que tuvo la ronda y las órdenes que se adelantaron.
        """
        adelantadas: list[str] = []
        cerrojo = threading.Lock()

        def ejecutor(orden: Sequence[str], _area: Path) -> actualizar.Resultado:
            with cerrojo:
                adelantadas.append(" ".join(orden))
                dejar_registros(Path(os.environ[CARPETA_DE_TURNOS]), 100 + len(adelantadas), {"cola.ejemplo.org": BAJA})
            return actualizar.Resultado(0, "")

        plan = descargas_en_paralelo.PlanDeDescargas(REGISTRO, actualizar.exigir_ordenes_del_modulo)
        opciones = actualizar.Opciones(pausa=0, en_paralelo=en_paralelo)
        carpeta = ""
        try:
            with (
                mock.patch.dict(os.environ, {}, clear=False),
                descargas_en_paralelo.adelantar_descargas(plan, self.base, ejecutor, opciones),
            ):
                carpeta = os.environ[CARPETA_DE_TURNOS]
                dejar_registros(Path(carpeta), 1, SERVIDORES)
                if ilegible:
                    (Path(carpeta) / "2.ritmo.json").write_text("{no es json", encoding="utf-8")
                if falla:
                    interrumpir()
        except RuntimeError:
            self.assertTrue(falla)
        return carpeta, adelantadas

    def test_en_serie_se_recogen_antes_de_retirar_la_carpeta(self) -> None:
        """La serie deja en el informe lo de su único proceso, y la reunión ve todavía la carpeta."""
        carpeta, adelantadas = self.ronda(en_paralelo=False)
        self.assertEqual(adelantadas, [])
        self.assertFalse(Path(carpeta).exists())
        recogido = ritmo.recoger()
        self.assertEqual(list(recogido.servidores), sorted(SERVIDORES))
        self.assertEqual(recogido.servidores["datos.ejemplo.cat"]["retry_after_s"], [30.0])
        self.reunir.assert_called_once()
        self.assertEqual(self.reunir.call_args.args[0], Path(carpeta))
        self.assertEqual(recogido.peticiones, {"lineas": 1, "bytes": recogido.archivo.stat().st_size} | NADA_RARO)
        self.assertIn(RUTA_PRIVADA, recogido.archivo.read_text())
        self.assertEqual(recogido.avisos, ())

    def test_en_paralelo_se_suman_los_registros_de_todos_los_procesos(self) -> None:
        """Cada cola deja su registro en la carpeta común; al cerrar se suman con los de la serie."""
        carpeta, adelantadas = self.ronda(en_paralelo=True)
        self.assertGreaterEqual(len(adelantadas), 1)
        self.assertFalse(Path(carpeta).exists())
        recogido = ritmo.recoger()
        self.assertEqual(recogido.servidores["cola.ejemplo.org"]["peticiones"], BAJA["peticiones"] * len(adelantadas))
        self.assertEqual(recogido.servidores["lento.ejemplo.es"]["peticiones"], RENDIDO["peticiones"])
        self.assertEqual(recogido.peticiones["lineas"], 1 + len(adelantadas))

    def test_una_ronda_que_falla_tambien_deja_su_resumen(self) -> None:
        """Si una fuente interrumpe la ronda, lo negociado hasta entonces no se pierde."""
        for en_paralelo in (False, True):
            with self.subTest(en_paralelo=en_paralelo):
                carpeta, _ = self.ronda(en_paralelo=en_paralelo, falla=True)
                self.assertFalse(Path(carpeta).exists())
                recogido = ritmo.recoger()
                self.assertIn("lento.ejemplo.es", recogido.servidores)
                self.assertGreaterEqual(recogido.peticiones["lineas"], 1)

    def test_un_registro_ilegible_no_tumba_el_ciclo_y_queda_anotado(self) -> None:
        """La ronda termina igual; el informe dice que no pudo resumir, con el tipo del error y sin su texto."""
        carpeta, _ = self.ronda(en_paralelo=False, ilegible=True)
        recogido = ritmo.recoger()
        self.assertEqual(recogido.servidores, {})
        self.assertEqual(len(recogido.avisos), 1)
        self.assertRegex(recogido.avisos[0], r"^No se ha podido resumir el ritmo de los servidores \(\w+\)\.$")
        self.assertNotIn(carpeta, recogido.avisos[0])
        self.assertEqual(recogido.peticiones["lineas"], 1)

    def test_si_no_se_pueden_reunir_las_peticiones_el_resumen_sigue_y_no_queda_archivo(self) -> None:
        """Un fallo de la reunión, o un recuento sin su forma, se anota; no queda un archivo a medias."""
        for efecto in (OSError(f"sin sitio en {self.base}"), None):
            with self.subTest(efecto=efecto):
                self.reunir.side_effect = efecto
                self.reunir.return_value = {"lineas": "muchas"}
                self.ronda(en_paralelo=False)
                recogido = ritmo.recoger()
                self.assertEqual(list(recogido.servidores), sorted(SERVIDORES))
                self.assertIsNone(recogido.peticiones)
                self.assertIsNone(recogido.archivo)
                self.assertRegex(recogido.avisos[0], r"^No se ha podido reunir el registro de peticiones \(")
                self.assertNotIn(str(self.base), recogido.avisos[0])
                self.assertEqual(list(self.temporales.glob("faro-peticiones-*")), [])

    def test_una_ronda_sin_peticiones_no_deja_un_archivo_vacio(self) -> None:
        """Un ciclo que no descargó nada no añade un registro vacío junto a su informe."""
        carpeta = self.base / "turnos"
        carpeta.mkdir()
        ritmo.cerrar_descargas(carpeta)
        recogido = ritmo.recoger()
        self.assertEqual((recogido.servidores, recogido.archivo, recogido.avisos), ({}, None, ()))
        self.assertEqual(recogido.peticiones["lineas"], 0)
        self.assertEqual(list(self.temporales.glob("faro-peticiones-*")), [])
        self.assertIsNone(ritmo.datos(recogido, ritmo.adjuntar(recogido, self.base / "informe"))["peticiones"])

    def test_lo_recogido_se_entrega_una_vez_y_otra_ronda_olvida_lo_pendiente(self) -> None:
        """El informe se lleva lo anotado; una ronda nueva no hereda el archivo de una que no llegó a su informe."""
        self.ronda(en_paralelo=False)
        primero = ritmo.recoger()
        self.assertIsNone(ritmo.recoger())
        ritmo._retirar(primero.archivo)
        self.ronda(en_paralelo=False)
        pendiente = ritmo._pendiente.get().archivo
        self.assertTrue(pendiente.exists())
        self.ronda(en_paralelo=False)
        self.assertFalse(pendiente.exists())


NADA_RARO = {"cortado": False, "descartadas": 0}


class EnElInforme(ConCarpetas):
    """El informe privado lleva la tabla, los motivos y el registro de peticiones; la tabla pública, nada de este."""

    def escribir(self, resumen: informe_de_la_actualizacion.Resumen) -> tuple[str, dict, Path]:
        """Escribe el informe en una raíz propia.

        Returns:
            Su Markdown, su JSON y la carpeta de informes.
        """
        raiz = self.base / "raiz"
        ruta = informe_de_la_actualizacion.escribir_informe(raiz, resumen, datetime(2026, 11, 30, 4, 15, tzinfo=UTC))
        return ruta.read_text(), json.loads(ruta.with_suffix(".json").read_bytes()), raiz / CARPETA_DE_INFORMES

    def del_ciclo(self, **recuento: object) -> ritmo.RitmoDelCiclo:
        """Un ritmo con su archivo de peticiones, como lo deja el cierre de las descargas.

        Returns:
            El ritmo del ciclo.
        """
        archivo = Path(tempfile.mkdtemp(prefix=ritmo.PREFIJO_DE_LA_CARPETA_PROPIA)) / "peticiones.jsonl"
        archivo.write_text(json.dumps(PETICION) + "\n", encoding="utf-8")
        peticiones = {"lineas": 1, "bytes": archivo.stat().st_size} | NADA_RARO | recuento
        return ritmo.RitmoDelCiclo(ritmo.sanear(SERVIDORES)[0], peticiones, archivo)

    def resumen(self, del_ciclo: ritmo.RitmoDelCiclo | None) -> informe_de_la_actualizacion.Resumen:
        """Un resumen en verde sin pasos.

        Returns:
            El resumen, con el ritmo dado.
        """
        return informe_de_la_actualizacion.Resumen("verde", [], Comparacion(None, [], []), [], 60.0, (), del_ciclo)

    def test_markdown_y_json_llevan_el_ritmo_y_el_registro_viaja_junto_al_informe(self) -> None:
        """La tabla, los motivos sin reintento y dónde está el JSONL, con sus líneas; el JSON, el resumen entero."""
        texto, datos, carpeta = self.escribir(self.resumen(self.del_ciclo()))
        self.assertIn("## Ritmo con cada servidor", texto)
        self.assertIn("| lento.ejemplo.es | 4 | 429×3, sin-respuesta×1 | 2 | 3 (6 s) | 0.5 → 2 | 3 | sí | sí |", texto)
        self.assertIn("- lento.ejemplo.es: rendido×1, servidor-aplazado×5", texto)
        self.assertIn("`2026-11-30-041500.peticiones.jsonl` (1 líneas", texto)
        self.assertNotIn("Aviso", texto)
        self.assertEqual(datos["ritmo"]["servidores"], ritmo.sanear(SERVIDORES)[0])
        self.assertEqual(datos["ritmo"]["peticiones"]["archivo"], "2026-11-30-041500.peticiones.jsonl")
        self.assertEqual(datos["ritmo"]["peticiones"]["lineas"], 1)
        junto = carpeta / "2026-11-30-041500.peticiones.jsonl"
        self.assertIn(RUTA_PRIVADA, junto.read_text())
        self.assertEqual(junto.stat().st_mode, (carpeta / "2026-11-30-041500.json").stat().st_mode)
        self.assertEqual(list(self.temporales.glob("faro-peticiones-*")), [])

    def test_un_registro_cortado_o_con_lineas_descartadas_se_avisa_a_la_vista(self) -> None:
        """Quien lee el informe sabe que el registro no está entero."""
        texto, datos, _ = self.escribir(self.resumen(self.del_ciclo(cortado=True, descartadas=3)))
        self.assertIn("**Aviso: el registro de peticiones llegó a su tope y está cortado.**", texto)
        self.assertIn("**Aviso: 3 líneas del registro no tenían la forma esperada.**", texto)
        self.assertEqual(
            (datos["ritmo"]["peticiones"]["cortado"], datos["ritmo"]["peticiones"]["descartadas"]), (True, 3)
        )

    def test_el_informe_recoge_lo_que_dejo_el_cierre_de_las_descargas(self) -> None:
        """Sin ritmo explícito, el informe se lleva lo pendiente y no queda nada para el siguiente."""
        carpeta = self.base / "turnos"
        carpeta.mkdir()
        dejar_registros(carpeta, 1, SERVIDORES)
        ritmo.cerrar_descargas(carpeta)
        texto, datos, _ = self.escribir(self.resumen(None))
        self.assertIn("| academy.ejemplo.org | 61 |", texto)
        self.assertEqual(datos["ritmo"]["peticiones"]["lineas"], 1)
        self.assertIsNone(ritmo.recoger())

    def test_sin_ronda_de_descargas_el_informe_no_inventa_ritmo(self) -> None:
        """Un informe de una actualización que no descargó nada no tiene sección ni archivo."""
        texto, datos, carpeta = self.escribir(self.resumen(None))
        self.assertNotIn("Ritmo con cada servidor", texto)
        self.assertIsNone(datos["ritmo"])
        self.assertEqual(sorted(p.suffix for p in carpeta.iterdir()), [".json", ".md"])

    def test_los_avisos_del_cierre_llegan_al_informe(self) -> None:
        """Lo que no se pudo leer consta en el Markdown y en el JSON."""
        aviso = "No se ha podido resumir el ritmo de los servidores (JSONDecodeError)."
        texto, datos, _ = self.escribir(self.resumen(ritmo.RitmoDelCiclo({}, None, None, (aviso,))))
        self.assertIn(f"**Aviso: {aviso}**", texto)
        self.assertIn("Este informe no tiene registro de peticiones.", texto)
        self.assertEqual(datos["ritmo"], {"servidores": {}, "peticiones": None, "avisos": [aviso]})

    def test_a_lo_publico_solo_va_la_tabla_sin_nada_del_registro_de_peticiones(self) -> None:
        """La tabla del job sale del informe saneada de nuevo: ni rutas, ni fuente, ni paso, ni el nombre del JSONL."""
        _, _, carpeta = self.escribir(self.resumen(self.del_ciclo()))
        informe = carpeta / "2026-11-30-041500.json"
        datos = json.loads(informe.read_bytes())
        datos["ritmo"]["servidores"][f"{CASA}/secreto"] = BAJA
        datos["ritmo"]["servidores"]["datos.ejemplo.cat"]["ruta"] = RUTA_PRIVADA
        informe.write_text(json.dumps(datos), encoding="utf-8")
        publico = "\n".join(ritmo.tabla_del_ultimo_informe(self.base))
        self.assertIn("### Ritmo con cada servidor en este ciclo", publico)
        self.assertIn("| datos.ejemplo.cat | 9 |", publico)
        for privado in (RUTA_PRIVADA, "consorci", "paso", "peticiones.jsonl", "/Users", "secreto", str(self.base)):
            self.assertNotIn(privado, publico)
        permitido = set("abcdefghijklmnopqrstuvwxyzáéíóú0123456789 .,-|→×()#:—\n") | set("RSPCEAT")
        self.assertEqual(set(publico) - permitido, set())

    def test_la_tabla_publica_no_usa_el_informe_de_un_ciclo_anterior(self) -> None:
        """El informe restaurado con la base es de otro día: con la hora de comienzo del job, no se publica."""
        self.escribir(self.resumen(self.del_ciclo()))
        del_informe = datetime(2026, 11, 30, 4, 15, tzinfo=UTC).timestamp()
        self.assertEqual(ritmo.tabla_del_ultimo_informe(self.base, del_informe + 1), [])
        self.assertEqual(len(ritmo.tabla_del_ultimo_informe(self.base, del_informe - 60)), 2 + 2 + 3)
        salida = io.StringIO()
        with redirect_stdout(salida):
            self.assertEqual(ritmo.principal([str(self.base), str(int(del_informe) - 60)]), 0)
            self.assertEqual(ritmo.principal([str(self.base), "no es un número"]), 0)
            self.assertEqual(ritmo.principal([]), 0)
        self.assertEqual(salida.getvalue().count("| lento.ejemplo.es |"), 1)

    def test_sin_informe_con_ritmo_la_tabla_publica_no_dice_nada(self) -> None:
        """Ni un informe ausente, ni uno ilegible, ni uno sin ritmo producen texto para el job."""
        self.assertEqual(ritmo.tabla_del_ultimo_informe(self.base), [])
        self.escribir(self.resumen(None))
        self.assertEqual(ritmo.tabla_del_ultimo_informe(self.base), [])
        (self.base / "raiz" / CARPETA_DE_INFORMES / "2026-12-01-041500.json").write_text("{roto", encoding="utf-8")
        self.assertEqual(ritmo.tabla_del_ultimo_informe(self.base), [])


if __name__ == "__main__":
    unittest.main()
