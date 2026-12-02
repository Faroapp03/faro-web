"""Cada intento de una petición a una fuente queda escrito, con sus campos, en el registro de peticiones del ciclo.

Contra el servidor local (127.0.0.1) con guion: 200, 429 con Retry-After, 503, 403, 500 y una redirección. De la
dirección solo se guarda el camino y los nombres de los parámetros; nada de lo que guarda este registro entra en el
resumen por servidor, que es lo único que sale del informe privado.
"""

import contextlib
import json
import sys
import tempfile
import types
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError

from plataforma_datos.comun import red, registro_de_peticiones
from plataforma_datos.comun.pruebas.servidor_simulado import RelojVirtual, Respuesta, ServidorSimulado, pausas_virtuales
from plataforma_datos.comun.registro_de_peticiones import SUFIJO, direccion_publica, origen_del_proceso, reunir
from plataforma_datos.comun.ritmo_adaptativo import ServidorAplazado, fecha_de_retry_after, resumir_registros
from plataforma_datos.comun.turnos_entre_procesos import TurnosEntreProcesos

SECRETOS = ("ana", "contrasena-secreta", "ficha-reservada")
CON_DATOS = "/buscar?usuario=ana&clave=contrasena-secreta"
CAMPOS_DEL_RESUMEN = {
    "peticiones",
    "codigos",
    "reintentos",
    "esperas",
    "segundos_esperados",
    "escalon_minimo_s",
    "escalon_final_s",
    "protestas",
    "retry_after_s",
    "sin_reintento",
    "rendido",
    "aplazado",
}


class CicloConCarpetaDeTurnos(unittest.TestCase):
    """Un proceso del ciclo con su carpeta de turnos, su reloj virtual y un servidor con guion."""

    def setUp(self) -> None:
        """Crea la carpeta de turnos donde el proceso deja sus registros."""
        temporal = tempfile.TemporaryDirectory()
        self.addCleanup(temporal.cleanup)
        self.carpeta = Path(temporal.name)
        self.reloj = RelojVirtual()

    def pedir(self, guion: dict[str, list[Respuesta]], rutas: list[str], **opciones: object) -> list[dict]:
        """Pide las rutas al servidor del guion, dejando pasar las fallas.

        Returns:
            Las líneas del registro de peticiones de este proceso, ya leídas.
        """
        turnos = TurnosEntreProcesos(self.carpeta, self.reloj.leer, self.reloj.dormir)
        with ServidorSimulado(guion).en_marcha() as servidor, pausas_virtuales(self.reloj, turnos) as pausas:
            self.servidor, self.pausas = servidor, pausas
            for ruta in rutas:
                with contextlib.suppress(HTTPError, ServidorAplazado):
                    red.descargar_url(servidor.url(ruta), **opciones)
        return self.lineas()

    def lineas(self) -> list[dict]:
        """Lee los registros de peticiones que hay en la carpeta de turnos.

        Returns:
            Una entrada por línea, en el orden en que se escribieron.
        """
        return [
            json.loads(linea)
            for archivo in sorted(self.carpeta.glob(f"*{SUFIJO}"))
            for linea in archivo.read_text(encoding="utf-8").splitlines()
        ]


class CadaIntentoQuedaEscrito(CicloConCarpetaDeTurnos):
    """Una línea por envío, con el código, la decisión del ritmo y la pausa antes y después."""

    def test_respuesta_correcta(self) -> None:
        """Un 200: una línea con método, camino, código, bytes, duración y la decisión «correcta»."""
        (linea,) = self.pedir({"/bien": [Respuesta(200, cuerpo=b"0123456789")]}, ["/bien"])
        self.assertRegex(linea["instante_utc"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$")
        esperado = {
            "servidor": "127.0.0.1",
            "metodo": "GET",
            "ruta": "/bien",
            "parametros": [],
            "intento": 1,
            "salto": 0,
            "enviada": True,
            "codigo": 200,
            "error": None,
            "bytes": 10,
            "retry_after_s": None,
            "decision": "correcta",
            "espera_s": None,
            "escalon_antes_s": 0.5,
            "escalon_despues_s": 0.5,
            "rendido": False,
            "aplazado": False,
        }
        self.assertEqual({campo: linea[campo] for campo in esperado}, esperado)
        self.assertGreaterEqual(linea["duracion_s"], 0.0)
        self.assertEqual(set(linea), registro_de_peticiones.CAMPOS)

    def test_html_202_rechazado_conserva_la_peticion_observada(self) -> None:
        """Cuenta el cuerpo leído y el Retry-After recibido aunque la fuente deniegue HTML y conserve su copia."""
        cuerpo = b"<!doctype html><title>Comprobacion</title>"
        url = "https://fuente.test/datos"
        respuesta = types.SimpleNamespace(
            status=202, url=url, headers={"Content-Type": "text/html", "Retry-After": "120"}
        )
        turnos = TurnosEntreProcesos(self.carpeta, self.reloj.leer, self.reloj.dormir)

        def exigir_datos(datos: bytes, cabeceras: object) -> None:
            self.assertEqual(datos, cuerpo)
            raise red.FormatoInesperado("La colección esperaba datos")

        with (
            pausas_virtuales(self.reloj, turnos),
            mock.patch.object(red, "abrir_peticion", return_value=contextlib.nullcontext(respuesta)) as abrir,
            mock.patch.object(red, "leer_respuesta_hasta", return_value=cuerpo),
            self.assertRaisesRegex(red.FormatoInesperado, "esperaba datos"),
        ):
            red.descargar_url(url, comprobar=exigir_datos)
        abrir.assert_called_once()
        (linea,) = self.lineas()
        self.assertEqual((linea["codigo"], linea["bytes"], linea["retry_after_s"]), (202, len(cuerpo), 120.0))
        self.assertFalse(linea["aplazado"])
        self.assertIsNone(linea["espera_s"])
        self.assertNotIn("Comprobacion", json.dumps(linea))

    def test_html_citilab_202_con_fecha_elegible_compartida_por_los_dos_intentos(self) -> None:
        """Ningún segundo proceso toca al servidor antes de su Retry-After, incluso si supera el tope de espera."""
        from plataforma_datos.cursos.fuentes.citilab.paginacion import totales_de_pagina

        for espera in (120, 900):
            with self.subTest(espera=espera), tempfile.TemporaryDirectory() as carpeta:
                turnos = TurnosEntreProcesos(Path(carpeta), self.reloj.leer, self.reloj.dormir)
                url = "https://fuente.test/datos"
                respuesta = types.SimpleNamespace(
                    status=202, url=url, headers={"Content-Type": "text/html", "Retry-After": str(espera)}
                )
                abrir = mock.Mock(return_value=contextlib.nullcontext(respuesta))
                with (
                    mock.patch.object(red, "abrir_peticion", abrir),
                    mock.patch.object(red, "leer_respuesta_hasta", return_value=b"<html>Comprobacion</html>"),
                ):
                    with (
                        pausas_virtuales(self.reloj, turnos),
                        self.assertRaisesRegex(red.FormatoInesperado, "Primer envío elegible"),
                    ):
                        red.descargar_url(
                            url, comprobar=lambda datos, cabeceras: totales_de_pagina(datos, cabeceras, 1)
                        )
                    self.reloj.dormir(60)  # cadencia normal del supervisor
                    with pausas_virtuales(self.reloj, turnos), self.assertRaises(ServidorAplazado):
                        red.descargar_url(url)
                    abrir.assert_called_once()
                    self.reloj.dormir(espera - 60)
                    with pausas_virtuales(self.reloj, turnos):
                        red.descargar_url(url)
                    self.assertEqual(abrir.call_count, 2)

                    lineas = [
                        json.loads(linea)
                        for ruta in Path(carpeta).glob(f"*{SUFIJO}")
                        for linea in ruta.read_text().splitlines()
                    ]
                    self.assertEqual(
                        [(i["enviada"], i["aplazado"]) for i in lineas], [(True, True), (False, True), (True, False)]
                    )
                    self.assertEqual(lineas[0]["retry_after_s"], espera)

    def test_solo_el_202_con_fecha_futura_y_contenido_pendiente_suspende_el_siguiente_envio(self) -> None:
        """Ni el HTML 200 ni un 202 sin un Retry-After válido abren un aplazamiento de dominio."""
        from plataforma_datos.cursos.fuentes.citilab.paginacion import totales_de_pagina

        for codigo, cabecera in ((200, "900"), (202, "inválida"), (202, "0"), (202, None)):
            with (
                self.subTest(codigo=codigo, cabecera=cabecera),
                pausas_virtuales(self.reloj) as pausas,
                pausas.consulta("https://fuente.test/a"),
            ):
                with self.assertRaises(red.FormatoInesperado), pausas.respuesta_recibida(codigo, cabecera):
                    totales_de_pagina(b"<html>", {}, 1)
                self.assertEqual(pausas.ritmo("https://fuente.test/b").contenido_pendiente_hasta, 0)
        with pausas_virtuales(self.reloj) as pausas, pausas.consulta("https://fuente.test/a"):
            with pausas.respuesta_recibida(202, "900"):
                totales_de_pagina(b"[]", {"x-wp-total": "0", "x-wp-totalpages": "0"}, 1)
            self.assertEqual(pausas.ritmo("https://fuente.test/b").contenido_pendiente_hasta, 0)

    def test_elegibilidad_se_calcula_desde_las_cabeceras_y_admite_fecha_http(self) -> None:
        """Se conservan los novecientos segundos completos y se identifica el primer instante en UTC."""
        ahora = datetime(2026, 12, 2, 4, tzinfo=UTC)
        elegible = ahora + timedelta(minutes=15)
        self.assertEqual(fecha_de_retry_after("900", ahora), (900, elegible))
        self.assertEqual(fecha_de_retry_after("Wed, 02 Dec 2026 04:15:00 GMT", ahora), (900, elegible))
        self.assertEqual(fecha_de_retry_after("99999999999999999999999", ahora)[1], datetime.max.replace(tzinfo=UTC))

    def test_429_con_retry_after_y_su_reintento(self) -> None:
        """La protesta y el reintento son dos líneas: la primera dice lo que pidió el servidor y lo que se decidió."""
        protesta, repetida = self.pedir({"/a": [Respuesta(429, {"Retry-After": "3"}), Respuesta(200)]}, ["/a"])
        self.assertEqual((protesta["codigo"], protesta["intento"], protesta["retry_after_s"]), (429, 1, 3.0))
        self.assertEqual((protesta["decision"], protesta["espera_s"]), ("protesta", 3.0))
        self.assertEqual((protesta["escalon_antes_s"], protesta["escalon_despues_s"]), (0.5, 2.0))
        self.assertTrue(protesta["aplazado"])
        self.assertEqual((repetida["codigo"], repetida["intento"], repetida["decision"]), (200, 2, "correcta"))
        self.assertAlmostEqual(repetida["espera_previa_s"], 3.0, delta=0.5)
        # La duración es la del envío y su lectura: no incluye los tres segundos esperados antes de salir.
        self.assertLess(repetida["duracion_s"], 1.0)

    def test_503_y_500_son_web_caida_sin_reintento(self) -> None:
        """Un 503 sin Retry-After y un 500: una línea cada uno, con la decisión «web-caida»."""
        lineas = self.pedir({"/a": [Respuesta(503)], "/b": [Respuesta(500)]}, ["/a", "/b"])
        vistas = [(linea["codigo"], linea["decision"], linea["espera_s"]) for linea in lineas]
        self.assertEqual(vistas, [(503, "web-caida", None), (500, "web-caida", None)])

    def test_403_se_repite_una_vez_y_queda_dicho_por_que_no_mas(self) -> None:
        """Dos líneas: la protesta que se repite y la que ya no, con su motivo."""
        primera, segunda = self.pedir({"/a": [Respuesta(403)]}, ["/a"])
        self.assertEqual((primera["codigo"], primera["decision"], primera["intento"]), (403, "protesta", 1))
        self.assertEqual((segunda["codigo"], segunda["decision"], segunda["intento"]), (403, "prohibido-repetido", 2))
        self.assertIsNone(segunda["espera_s"])

    def test_redireccion_son_dos_lineas_con_su_salto(self) -> None:
        """El salto y su destino quedan en líneas distintas del mismo intento."""
        guion = {"/viejo": [Respuesta(302, {"Location": "/nuevo"})], "/nuevo": [Respuesta(200)]}
        origen, destino = self.pedir(guion, ["/viejo"])
        self.assertEqual((origen["ruta"], origen["salto"], origen["decision"]), ("/viejo", 0, "redireccion"))
        self.assertEqual(origen["codigo"], 302)
        self.assertEqual((destino["ruta"], destino["salto"], destino["decision"]), ("/nuevo", 1, "correcta"))
        self.assertEqual((origen["intento"], destino["intento"], destino["codigo"]), (1, 1, 200))

    def test_un_envio_con_cuerpo_es_post(self) -> None:
        """El método distingue una lectura de un envío con cuerpo."""
        (linea,) = self.pedir({"/a": [Respuesta(200)]}, ["/a"], cuerpo=b"x")
        self.assertEqual(linea["metodo"], "POST")

    def test_sin_conexion_queda_la_clase_del_error(self) -> None:
        """Un puerto en el que nadie escucha: una línea sin código, con la clase del error de red."""
        turnos = TurnosEntreProcesos(self.carpeta, self.reloj.leer, self.reloj.dormir)
        with ServidorSimulado({"/a": [Respuesta(200)]}).en_marcha() as servidor:
            cerrada = servidor.url("/a")
        with pausas_virtuales(self.reloj, turnos), contextlib.suppress(OSError):
            red.descargar_url(cerrada)
        (linea,) = self.lineas()
        self.assertEqual((linea["codigo"], linea["decision"], linea["enviada"]), (None, "web-caida", True))
        self.assertEqual(linea["error"], "ConnectionRefusedError")

    def test_la_peticion_que_no_sale_tambien_queda_escrita(self) -> None:
        """Con el servidor rendido y aplazado, la petición siguiente deja una línea «no-enviada»."""
        lineas = self.pedir({"/a": [Respuesta(403)]}, ["/a"] * 4)
        self.assertEqual([linea["enviada"] for linea in lineas], [True] * 5 + [False])
        ultima = lineas[-1]
        self.assertEqual(
            (ultima["decision"], ultima["error"], ultima["codigo"]), ("no-enviada", "ServidorAplazado", None)
        )
        self.assertTrue(ultima["rendido"] and ultima["aplazado"])
        self.assertEqual(len(self.servidor.recibidas), 5)

    def test_un_cliente_propio_con_pausa_fija_no_se_registra(self) -> None:
        """El almacén, el mantenimiento y las dependencias no pasan por este registro ni por el resumen."""
        turnos = TurnosEntreProcesos(self.carpeta, self.reloj.leer, self.reloj.dormir)
        with pausas_virtuales(self.reloj, turnos), red.turno_por_dominio("https://almacen.example/objeto/privado"):
            pass
        self.assertEqual(self.lineas(), [])
        self.assertEqual(resumir_registros(self.carpeta), {})


class NadaPrivadoSaleDelRegistro(CicloConCarpetaDeTurnos):
    """De la dirección, el camino y los nombres de los parámetros; al resumen, solo servidores y números."""

    def test_de_la_consulta_solo_los_nombres_de_sus_parametros(self) -> None:
        """Los valores de la consulta no se escriben en ningún archivo de la carpeta de turnos."""
        (linea,) = self.pedir({CON_DATOS: [Respuesta(200)]}, [CON_DATOS])
        self.assertEqual((linea["ruta"], linea["parametros"]), ("/buscar", ["clave", "usuario"]))
        escrito = "".join(
            archivo.read_text(encoding="utf-8") for archivo in self.carpeta.iterdir() if archivo.is_file()
        )
        for secreto in SECRETOS:
            self.assertNotIn(secreto, escrito)

    def test_credenciales_fragmento_y_nombres_raros_no_se_guardan(self) -> None:
        """Ni usuario ni contraseña ni fragmento; un nombre de parámetro que no es un identificador se sustituye."""
        ruta, parametros = direccion_publica("https://ana:clav@h.example/a/b?x=1&ficha reservada=2#zona")
        self.assertEqual((ruta, parametros), ("/a/b", ["?", "x"]))
        self.assertEqual(direccion_publica("https://h.example"), ("/", []))

    def test_el_resumen_por_servidor_solo_lleva_servidores_y_numeros(self) -> None:
        """Ni caminos ni parámetros ni fuente ni paso llegan al resumen que sale del informe privado."""
        guion = {
            CON_DATOS: [Respuesta(429, {"Retry-After": "2"}), Respuesta(200)],
            "/ficha-reservada": [Respuesta(200)],
        }
        self.pedir(guion, [CON_DATOS, "/ficha-reservada"])
        resumen = resumir_registros(self.carpeta)
        self.assertEqual(list(resumen), ["127.0.0.1"])
        self.assertEqual(set(resumen["127.0.0.1"]), CAMPOS_DEL_RESUMEN)
        texto = json.dumps(resumen, ensure_ascii=False)
        for privado in (*SECRETOS, "buscar", "usuario", "clave", "fuente", "paso", "ruta"):
            self.assertNotIn(privado, texto)

    def test_el_resumen_dice_lo_negociado_con_el_servidor(self) -> None:
        """Peticiones, esperas y su suma, pausa mínima y final, protestas con su Retry-After, rendido y aplazado."""
        guion = {"/a": [Respuesta(200)], "/b": [Respuesta(429, {"Retry-After": "2"}), Respuesta(200)]}
        self.pedir(guion, ["/a"] * 9 + ["/b"])
        resumen = resumir_registros(self.carpeta)["127.0.0.1"]
        self.assertEqual((resumen["peticiones"], resumen["reintentos"], resumen["protestas"]), (11, 1, 1))
        self.assertEqual((resumen["escalon_minimo_s"], resumen["escalon_final_s"]), (0.2, 2.0))
        self.assertEqual((resumen["retry_after_s"], resumen["rendido"]), ([2.0], False))
        self.assertEqual(resumen["esperas"], 10)
        self.assertAlmostEqual(resumen["segundos_esperados"], 3 * 0.5 + 3 * 0.3 + 3 * 0.2 + 2.0, delta=1.0)

    def test_la_fuente_y_el_paso_salen_del_modulo_y_de_su_orden(self) -> None:
        """`python -m plataforma_datos.<fuente> <orden>`: identificadores del código, nunca rutas ni argumentos."""
        principal = types.SimpleNamespace(
            __spec__=types.SimpleNamespace(name="plataforma_datos.cursos.fuentes.x.lector")
        )
        with mock.patch.dict(sys.modules, {"__main__": principal}), mock.patch.object(sys, "argv", ["x", "descargar"]):
            self.assertEqual(origen_del_proceso(), ("cursos.fuentes.x.lector", "descargar"))
        with (
            mock.patch.dict(sys.modules, {"__main__": principal}),
            mock.patch.object(sys, "argv", ["x", "/ruta/privada"]),
        ):
            self.assertEqual(origen_del_proceso(), ("cursos.fuentes.x.lector", ""))
        ajeno = types.SimpleNamespace(__spec__=types.SimpleNamespace(name="otro.paquete"))
        with mock.patch.dict(sys.modules, {"__main__": ajeno}):
            self.assertEqual(origen_del_proceso()[0], "")


class TopeYReunion(CicloConCarpetaDeTurnos):
    """El registro deja de crecer en su tope y lo dice; el reunido valida, ordena y respeta el mismo tope."""

    def test_un_proceso_deja_de_escribir_al_llegar_al_tope_y_lo_avisa(self) -> None:
        """Con un tope de tres líneas: tres intentos, una línea de aviso y nada más."""
        with mock.patch.object(registro_de_peticiones, "MAX_LINEAS", 3):
            lineas = self.pedir({"/a": [Respuesta(200)]}, ["/a"] * 6)
        self.assertEqual(len(lineas), 4)
        self.assertEqual((lineas[-1]["cortado"], lineas[-1]["lineas"]), (True, 3))
        resultado = reunir(self.carpeta, self.carpeta / "reunido.jsonl")
        self.assertEqual((resultado["lineas"], resultado["cortado"], resultado["descartadas"]), (3, True, 0))

    def test_el_reunido_junta_los_procesos_por_instante_y_descarta_lo_que_no_es_un_intento(self) -> None:
        """Dos procesos y basura en la carpeta: el reunido solo lleva intentos válidos, en orden."""
        self.pedir({"/a": [Respuesta(200)]}, ["/a"] * 2)
        (propio,) = self.carpeta.glob(f"*{SUFIJO}")
        primera, segunda = propio.read_text(encoding="utf-8").splitlines()
        propio.write_text(segunda + "\n", encoding="utf-8")
        intruso = json.dumps({**json.loads(primera), "servidor": "../../etc/passwd"})
        desconocido = json.dumps({**json.loads(primera), "cabeceras": {"Cookie": "x"}})
        (self.carpeta / f"otro{SUFIJO}").write_text(
            "\n".join((primera, "esto no es JSON", intruso, desconocido, "[1, 2]")) + "\n", encoding="utf-8"
        )
        destino = self.carpeta / "reunido.jsonl"
        resultado = reunir(self.carpeta, destino)
        reunidas = destino.read_text(encoding="utf-8").splitlines()
        self.assertEqual([json.loads(linea) for linea in reunidas], [json.loads(primera), json.loads(segunda)])
        self.assertEqual((resultado["lineas"], resultado["descartadas"], resultado["cortado"]), (2, 4, False))
        self.assertEqual(resultado["bytes"], destino.stat().st_size)
        self.assertNotIn("Cookie", destino.read_text(encoding="utf-8"))

    def test_el_reunido_respeta_su_tope_y_lo_dice(self) -> None:
        """Con tope de una línea o de pocos bytes, el reunido se corta y avisa."""
        self.pedir({"/a": [Respuesta(200)]}, ["/a"] * 3)
        por_lineas = reunir(self.carpeta, self.carpeta / "uno.jsonl", max_lineas=1)
        self.assertEqual((por_lineas["lineas"], por_lineas["cortado"]), (1, True))
        por_bytes = reunir(self.carpeta, self.carpeta / "dos.jsonl", max_bytes=10)
        self.assertEqual((por_bytes["lineas"], por_bytes["bytes"], por_bytes["cortado"]), (0, 0, True))

    def test_sin_carpeta_de_turnos_no_se_escribe_nada(self) -> None:
        """Fuera de un ciclo (sin turnos) el transporte no deja ningún registro."""
        with ServidorSimulado({"/a": [Respuesta(200)]}).en_marcha() as servidor, pausas_virtuales(self.reloj):
            red.descargar_url(servidor.url("/a"))
        self.assertEqual(list(self.carpeta.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
