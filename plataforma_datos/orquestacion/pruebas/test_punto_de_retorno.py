"""El punto de retorno con la composición, el paquete, el motor y el almacén de prueba reales, sin red.

Cada caso recorre dos trabajos: el primero falla (un corte a mitad de la composición, un paso intermedio en rojo, las
comprobaciones en rojo) y el supervisor guarda lo aplicado; el segundo empieza en otra carpeta, con la misma base, y
retoma solo. La igualdad con un ciclo sin fallos se comprueba con la regla de `test_tramos_de_composicion`.
"""

import json
import os
import shutil
import threading
import time
import unittest
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from plataforma_datos.cursos import almacen_catalogo, tramos_de_composicion
from plataforma_datos.cursos import componer_catalogo as componer
from plataforma_datos.cursos.pruebas import test_tramos_de_composicion as cursos
from plataforma_datos.orquestacion import (
    actualizar,
    candidato,
    comprobaciones_remotas,
    ejecutor_operativo,
    punto_de_retorno,
)
from plataforma_datos.orquestacion import guardado_del_retorno as guardado
from plataforma_datos.orquestacion import reanudacion_de_entradas as reanudar
from plataforma_datos.orquestacion.modulos import MODULOS, carpetas
from plataforma_datos.orquestacion.pruebas import test_ejecutor_operativo
from plataforma_datos.orquestacion.pruebas import test_lotes_de_entradas as fixture_lotes
from plataforma_datos.orquestacion.pruebas.test_comprobaciones_remotas import evidencia
from plataforma_datos.orquestacion.pruebas.test_entradas_por_fuente import AlmacenPrivado

BASE = {"revisionCodigo": "1" * 40, "sha256Manifiesto": "2" * 64}
CODIGO = "c" * 64
OBSERVADA = "2026-11-26T14:00:00Z"
AHORA = datetime(2026, 11, 26, 18, tzinfo=UTC)
ACADEMY = f"claude_academy:{tramos_de_composicion.VALIDADO}"
PENDIENTE_DE_BARCELONA = f"barcelonactiva:{tramos_de_composicion.PENDIENTE}"
VIGENTE_DE_BARCELONA = f"barcelonactiva:{tramos_de_composicion.VALIDADO}"
TICH = next(modulo for modulo in MODULOS if modulo.id == "tich")


class CorteDelMotor(Exception):
    """El corte simulado del motor: sale del ámbito del supervisor como sale un plazo agotado."""


def reserva(numero: int) -> SimpleNamespace:
    """La identidad de un trabajo con su propia reserva.

    Returns:
        Lo que el punto de retorno lee de la configuración del ejecutor.
    """
    return SimpleNamespace(
        run_id=str(100 + numero),
        revision_reserva=7 + numero,
        solicitud_id=f"e94ce173-13c4-410b-8c45-a19c524da{numero:03d}",
        reanudar_entradas=False,
        accion="comprobar-programada",
        checkout=Path(),
        revision_codigo="a" * 40,
    )


class PuntoDeRetornoDeLaComposicion(unittest.TestCase):
    """El supervisor guarda los tramos al salir del motor, falle como falle, y otro trabajo los retoma."""

    def setUp(self) -> None:
        """Una instalación con dos fuentes por aplicar, un almacén privado de disco y el diario capturado."""
        self.cursos = cursos.TramosDeLaComposicion()
        self.cursos.setUp()
        self.addCleanup(self.cursos.doCleanups)
        self.trabajos = self.cursos.trabajo / "trabajos"
        self.trabajos.mkdir()
        self.almacen = AlmacenPrivado(self.cursos.trabajo / "almacen-privado")
        self.eventos: list[dict] = []
        for parche in (
            mock.patch.object(punto_de_retorno, "codigo_de_la_composicion", side_effect=lambda _: self.codigo),
            mock.patch.object(reanudar, "_codigo_de_lectores", return_value={}),
            mock.patch.object(
                punto_de_retorno.diario,
                "anotar",
                side_effect=lambda fase, estado, **datos: self.eventos.append({"estado": estado, **datos}),
            ),
        ):
            parche.start()
            self.addCleanup(parche.stop)
        self.codigo = CODIGO

    def _clave(self) -> str:
        partida = tramos_de_composicion.identidad(self.cursos.caso.raiz / almacen_catalogo.RUTA)
        return punto_de_retorno.clave_del_control(partida)

    def _evento(self, estado: str, parte: str) -> dict:
        return next(e for e in reversed(self.eventos) if e["estado"] == estado and e.get("parte") == parte)

    def _trabajo(self, nombre: str, origen: Path | None = None) -> Path:
        directorio = self.trabajos / nombre
        directorio.mkdir()
        shutil.copytree(origen or self.cursos.caso.raiz, directorio / "candidato")
        shutil.copytree(directorio / "candidato", directorio / "area")
        return directorio

    def _paquete(
        self, directorio: Path, *, cortar_en: int | None = None, falla: actualizar.Orden | None = None
    ) -> dict:
        """Ejecuta el paquete real sobre el candidato con la composición real; solo dobla las órdenes de Node.

        Returns:
            Cuántas veces aplicó de verdad cada fuente y, si el paquete terminó, su resultado.
        """
        veces = {"academy": 0, "cibernarium": 0, "resultado": None}
        academy, cibernarium = componer._aplicar_academy, componer._aplicar_cibernarium

        def aplicar_academy(*argumentos: object, **opciones: object) -> Path:
            veces["academy"] += 1
            return academy(*argumentos, **opciones)

        def aplicar_cibernarium(*argumentos: object, **opciones: object) -> Path:
            veces["cibernarium"] += 1
            if veces["cibernarium"] == cortar_en:
                raise CorteDelMotor
            return cibernarium(*argumentos, **opciones)

        def ejecutar(orden: list[str], candidata: Path) -> actualizar.Resultado:
            if tuple(orden) == tuple(actualizar.EXPORTAR_EL_PAQUETE.orden):
                self.cursos.caso._paquete(candidata, nuevo=True)
            elif tuple(orden) == tuple(actualizar.COMPONER_EL_CATALOGO.orden):
                componer.componer(raiz=candidata, corte_utc=cursos.CORTE)
            elif falla is not None and tuple(orden) == tuple(falla.orden):
                return actualizar.Resultado(1, "fallo simulado")
            return actualizar.Resultado(0, "")

        with (
            mock.patch.object(componer, "_aplicar_academy", aplicar_academy),
            mock.patch.object(componer, "_aplicar_cibernarium", aplicar_cibernarium),
        ):
            _, _, veces["resultado"] = actualizar.ejecutar_paquete(
                directorio / "candidato", directorio / "area", ejecutar, actualizar.Opciones()
            )
        return veces

    def _ciclo(self, nombre: str, numero: int, **fallo: object) -> tuple[Path, dict]:
        """Un trabajo entero del supervisor: retoma, lanza el paquete en su ámbito y guarda al salir.

        Returns:
            La carpeta del trabajo y lo que hizo su paquete.
        """
        directorio = self._trabajo(nombre, fallo.pop("origen", None))
        configuracion = reserva(numero)
        with punto_de_retorno.conservar(configuracion, directorio, BASE, self.almacen):
            entorno = punto_de_retorno.retomar(configuracion, directorio, {"baseOperativa": BASE}, self.almacen)
            # La carpeta de los tramos no va en el entorno del trabajo: solo la recibe el motor.
            self.assertNotIn(tramos_de_composicion.VARIABLE, entorno)
            carpeta = punto_de_retorno.para_componer(directorio)
            self.assertEqual(carpeta, {tramos_de_composicion.VARIABLE: str(directorio / "tramos-de-composicion")})
            self.con_hora_limite = punto_de_retorno.HORA_LIMITE in entorno
            with mock.patch.dict(os.environ, carpeta):
                return directorio, self._paquete(directorio, **fallo)

    def _entero(self) -> Path:
        """Un ciclo sin fallos ni punto de retorno, para comparar.

        Returns:
            Su candidato, con el paquete publicado.
        """
        directorio = self._trabajo("entero")
        os.environ.pop(tramos_de_composicion.VARIABLE, None)
        hecho = self._paquete(directorio)
        self.assertEqual(hecho["resultado"].veredicto, actualizar.VERDE, hecho["resultado"].motivo)
        self.assertEqual((hecho["academy"], hecho["cibernarium"]), (1, 2))
        return directorio / "candidato"

    def _exigir_igual_al_entero(self, candidato: Path, entero: Path) -> None:
        self.assertEqual(cursos.contenido(candidato), cursos.contenido(entero))
        self.assertEqual(cursos.recibo(candidato), cursos.recibo(entero))
        self.assertNotEqual(cursos.contenido(candidato), cursos.contenido(self.cursos.caso.raiz))

    def test_un_corte_a_mitad_de_la_composicion_se_guarda_y_el_siguiente_ciclo_sigue_desde_ahi(self) -> None:
        """El motor se corta aplicando el Cibernàrium: lo aplicado queda en el almacén y no se repite."""
        entero = self._entero()
        with self.assertRaises(CorteDelMotor):
            self._ciclo("cortado", 0, cortar_en=2)
        self.assertEqual(self._evento("ausente", "composicion")["motivo"], punto_de_retorno.SIN_PUNTO)
        guardado = self._evento("guardado", "composicion")
        self.assertEqual(guardado["conResultado"], ["barcelonactiva", "claude_academy"])
        self.assertFalse(self.con_hora_limite)

        directorio, hecho = self._ciclo("retomado", 1)
        self.assertEqual(hecho["resultado"].veredicto, actualizar.VERDE, hecho["resultado"].motivo)
        self.assertEqual((hecho["academy"], hecho["cibernarium"]), (0, 1))
        self.assertTrue(self.con_hora_limite)
        self.assertEqual(self._evento("retomado", "composicion")["conResultado"], ["barcelonactiva", "claude_academy"])
        usado = self._evento("usado", "composicion")
        self.assertLessEqual({ACADEMY, PENDIENTE_DE_BARCELONA}, set(usado["retomados"]))
        self.assertEqual(usado["desde"], VIGENTE_DE_BARCELONA)
        self.assertNotIn(ACADEMY, usado["aplicados"])
        self._exigir_igual_al_entero(directorio / "candidato", entero)
        # El paquete se publicó: sobre el almacén de partida ya no hay nada que retomar, y no se guarda.
        self.assertEqual(self._evento("sin-guardar", "composicion")["motivo"], punto_de_retorno.PAQUETE_PUBLICADO)
        self.assertEqual(json.loads(self.almacen.controles[self._clave()])["runId"], "100")

    def test_los_tramos_se_guardan_mientras_el_motor_compone_sin_esperar_a_que_termine(self) -> None:
        """Con el lote ya confirmado, cada tramo llega al almacén mientras se compone: un job cancelado lo conserva."""
        directorio = self._trabajo("vigilado")
        configuracion = reserva(0)
        guardado_en_marcha: list[dict] = []
        cibernarium = componer._aplicar_cibernarium

        def guardado() -> list[dict]:
            if self._clave() not in self.almacen.controles:
                return []
            tabla = json.loads(self.almacen.controles[self._clave()])["tabla"]
            return json.loads(self.almacen.ruta(f"blobs/{tabla['sha256']}").read_bytes())["tramos"]

        def esperar_al_guardado(*argumentos: object, **opciones: object) -> Path:
            # El motor sigue componiendo: lo que ya está en el almacén no depende de cómo termine el trabajo.
            limite = time.monotonic() + 30
            while not guardado_en_marcha and time.monotonic() < limite:
                guardado_en_marcha.extend(fila for fila in guardado() if fila["fuente"] == "claude_academy")
                time.sleep(0.05)
            return cibernarium(*argumentos, **opciones)

        with (
            mock.patch.object(punto_de_retorno, "PAUSA_DE_VIGILANCIA_S", 0.05),
            mock.patch.object(componer, "_aplicar_cibernarium", esperar_al_guardado),
            punto_de_retorno.conservar(configuracion, directorio, BASE, self.almacen),
        ):
            punto_de_retorno.retomar(configuracion, directorio, {"baseOperativa": BASE}, self.almacen)
            reanudar._escribir(directorio / reanudar.CONFIRMACION, {"confirmadas": True})
            with mock.patch.dict(os.environ, punto_de_retorno.para_componer(directorio)):
                componer.componer(raiz=directorio / "area", corte_utc=cursos.CORTE)
        self.assertEqual([fila["tipo"] for fila in guardado_en_marcha], [tramos_de_composicion.VALIDADO])
        self.assertIsNotNone(guardado_en_marcha[0]["inventario"])
        self.assertGreater(len([e for e in self.eventos if e["estado"] == "guardado"]), 1)

    def _fallo_tras_componer(self, falla: actualizar.Orden) -> None:
        entero = self._entero()
        _, hecho = self._ciclo("rechazado", 0, falla=falla)
        self.assertEqual(hecho["resultado"].veredicto, actualizar.AMBAR)
        self.assertIn(falla.nombre, hecho["resultado"].motivo)
        self.assertEqual((hecho["academy"], hecho["cibernarium"]), (1, 2))
        # El rechazo no publica: el candidato conserva su almacén de partida y la composición queda guardada entera.
        self.assertEqual(self._evento("guardado", "composicion")["conResultado"], ["barcelonactiva", "claude_academy"])

        directorio, hecho = self._ciclo("retomado", 1)
        self.assertEqual(hecho["resultado"].veredicto, actualizar.VERDE, hecho["resultado"].motivo)
        self.assertEqual((hecho["academy"], hecho["cibernarium"]), (0, 0))
        usado = self._evento("usado", "composicion")
        self.assertLessEqual({ACADEMY, PENDIENTE_DE_BARCELONA, VIGENTE_DE_BARCELONA}, set(usado["retomados"]))
        self._exigir_igual_al_entero(directorio / "candidato", entero)

    def test_un_error_en_un_paso_intermedio_no_repite_la_composicion_ya_hecha(self) -> None:
        """Falla el ensamblado, después de componer: el siguiente ciclo no vuelve a aplicar ninguna fuente."""
        self._fallo_tras_componer(actualizar.ENSAMBLADO[1])

    def test_un_rechazo_de_la_validacion_no_repite_la_composicion_ya_hecha(self) -> None:
        """Fallan las comprobaciones de los datos: el paquete se rechaza y la composición se retoma entera."""
        self._fallo_tras_componer(actualizar.COMPROBACIONES[0])

    def test_un_punto_incompatible_se_descarta_con_su_motivo_y_el_ciclo_compone_todo(self) -> None:
        """Otro código, otra base o un guardado alterado: motivo cerrado, nada retomado y el mismo resultado."""
        entero = self._entero()
        with self.assertRaises(CorteDelMotor):
            self._ciclo("cortado", 0, cortar_en=2)
        clave = self._clave()
        self.assertEqual(json.loads(self.almacen.controles[clave])["codigo"], CODIGO)

        self.codigo = "d" * 64
        directorio, hecho = self._ciclo("otro-codigo", 1)
        self.assertEqual(self._evento("descartado", "composicion")["motivo"], punto_de_retorno.CODIGO_DISTINTO)
        self.assertEqual((hecho["academy"], hecho["cibernarium"]), (1, 2))
        self.assertFalse(self.con_hora_limite)
        self._exigir_igual_al_entero(directorio / "candidato", entero)
        self.codigo = CODIGO

        # Otra base: el almacén ya compuesto no tiene punto guardado, y la tabla de la base anterior no le sirve.
        self.eventos.clear()
        self._ciclo("otra-base", 2, origen=entero)
        self.assertEqual(self._evento("ausente", "composicion")["motivo"], punto_de_retorno.SIN_PUNTO)
        self.assertEqual(self._evento("usado", "composicion")["retomados"], [])

        # El guardado del trabajo cortado sigue vigente (los ciclos en verde no guardan), pero con un byte cambiado
        # en su tabla: no se usa nada de él.
        control = json.loads(self.almacen.controles[clave])
        self.assertEqual((control["codigo"], control["runId"]), (CODIGO, "100"))
        tabla = self.almacen.ruta(f"blobs/{control['tabla']['sha256']}")
        tabla.write_bytes(tabla.read_bytes().replace(b"claude_academy", b"claude_academia"))
        self.eventos.clear()
        directorio, hecho = self._ciclo("alterado", 4)
        self.assertEqual(self._evento("descartado", "composicion")["motivo"], punto_de_retorno.NO_VERIFICABLE)
        self.assertEqual((hecho["academy"], hecho["cibernarium"]), (1, 2))
        self.assertEqual(self._evento("usado", "composicion")["retomados"], [])
        self._exigir_igual_al_entero(directorio / "candidato", entero)

    def _cambiar_inventario(self, cambiar: object) -> None:
        """Deja en el almacén un control cuya primera fila con resultado cita un inventario cambiado y bien sellado."""
        control = json.loads(self.almacen.controles[self._clave()])
        tabla = guardado.leer_blob(control["tabla"], guardado.MAX_TABLA_BYTES, self.almacen)
        fila = next(fila for fila in tabla["tramos"] if fila["inventario"] is not None)
        inventario = guardado.leer_blob(fila["inventario"], guardado.MAX_INVENTARIO_BYTES, self.almacen)
        cambiar(inventario)
        fila["inventario"] = guardado.guardar_blob(guardado.canonico(inventario), self.almacen)
        control["tabla"] = guardado.guardar_blob(guardado.canonico(tabla), self.almacen)
        self.almacen.controles[self._clave()] = guardado.canonico(control)

    def test_un_inventario_con_rutas_fuera_de_su_carpeta_o_un_enlace_no_escribe_nada_fuera(self) -> None:
        """Las rutas del inventario las dicta el almacén: con `..`, absolutas o a través de un enlace, se descarta."""
        with self.assertRaises(CorteDelMotor):
            self._ciclo("cortado", 0, cortar_en=2)
        guardado_intacto = self.almacen.controles[self._clave()]
        fuera = self.trabajos / "fuera"
        # Desde `<trabajo>/tramos-de-composicion/tramoNNNN`, tres niveles arriba es la carpeta de los trabajos.
        rutas = {"dos-puntos": "../../../fuera/dos-puntos.bin", "absoluta": str(fuera / "absoluta.bin")}
        for numero, (nombre, ruta) in enumerate(rutas.items(), start=1):
            with self.subTest(ruta=nombre):
                self.almacen.controles[self._clave()] = guardado_intacto
                self._cambiar_inventario(lambda inventario, ruta=ruta: inventario["archivos"][0].update(ruta=ruta))
                directorio = self._trabajo(nombre)
                self.eventos.clear()
                punto_de_retorno.retomar(reserva(numero), directorio, {"baseOperativa": BASE}, self.almacen)
                self.assertFalse(fuera.exists())
                descartado = self._evento("descartado", "composicion")
                self.assertEqual(descartado["motivo"], punto_de_retorno.NO_VERIFICABLE)
                self.assertEqual(descartado["clase"], "GeneracionInvalida")
                self.assertEqual(list((directorio / punto_de_retorno.CARPETA_DE_TRAMOS).iterdir()), [])

        # Un enlace donde iría el resultado: nada se recupera a través de él.
        self.almacen.controles[self._clave()] = guardado_intacto
        directorio = self._trabajo("enlace")
        ajena = self.trabajos / "ajena"
        ajena.mkdir()
        carpeta = directorio / punto_de_retorno.CARPETA_DE_TRAMOS
        carpeta.mkdir()
        for numero in range(1, 10):
            (carpeta / f"tramo{numero:04d}").symlink_to(ajena, target_is_directory=True)
        self.eventos.clear()
        self.assertFalse(punto_de_retorno.recuperar_tramos(reserva(3), directorio, self.almacen))
        self.assertEqual(self._evento("descartado", "composicion")["motivo"], punto_de_retorno.NO_VERIFICABLE)
        self.assertEqual(list(ajena.iterdir()), [])
        self.assertEqual(list(carpeta.iterdir()), [])

        # Con el guardado intacto y una carpeta nueva, lo mismo sí se retoma: lo que lo impedía era la ruta.
        self.eventos.clear()
        punto_de_retorno.retomar(reserva(4), self._trabajo("intacto"), {"baseOperativa": BASE}, self.almacen)
        self.assertEqual(self._evento("retomado", "composicion")["conResultado"], ["barcelonactiva", "claude_academy"])

    def test_el_inventario_bajado_se_valida_con_sus_tipos_y_sus_topes(self) -> None:
        """Cada entrada lleva exactamente su ruta canónica, su huella y su tamaño, y el conjunto tiene topes."""
        archivo = {"ruta": "catalogo.sqlite3", "bytes": 3, "sha256": "a" * 64}
        valido = {"version": 1, "archivos": [archivo, {**archivo, "ruta": "evidencias/a.html"}]}
        self.assertEqual(guardado.archivos_del_inventario(valido), valido["archivos"])
        invalidos = {
            "sin-lista": {"version": 1, "archivos": {}},
            "vacio": {"version": 1, "archivos": []},
            "otra-version": {**valido, "version": 2},
            "campo-de-mas": {**valido, "otro": 1},
            "ruta-con-dos-puntos": {"version": 1, "archivos": [{**archivo, "ruta": "a/../b"}]},
            "ruta-absoluta": {"version": 1, "archivos": [{**archivo, "ruta": "/etc/x"}]},
            "ruta-vacia": {"version": 1, "archivos": [{**archivo, "ruta": ""}]},
            "ruta-que-no-es-texto": {"version": 1, "archivos": [{**archivo, "ruta": 7}]},
            "ruta-de-secreto": {"version": 1, "archivos": [{**archivo, "ruta": ".env"}]},
            "bytes-en-texto": {"version": 1, "archivos": [{**archivo, "bytes": "3"}]},
            "bytes-negativos": {"version": 1, "archivos": [{**archivo, "bytes": -1}]},
            "bytes-booleanos": {"version": 1, "archivos": [{**archivo, "bytes": True}]},
            "bytes-sobre-el-tope": {"version": 1, "archivos": [{**archivo, "bytes": guardado.MAX_ARCHIVO_BYTES + 1}]},
            "huella-corta": {"version": 1, "archivos": [{**archivo, "sha256": "a" * 63}]},
            "entrada-con-otro-campo": {"version": 1, "archivos": [{**archivo, "modo": 0o777}]},
            "ruta-repetida": {"version": 1, "archivos": [archivo, archivo]},
            "ruta-dentro-de-otra": {"version": 1, "archivos": [archivo, {**archivo, "ruta": "catalogo.sqlite3/x"}]},
        }
        for nombre, documento in invalidos.items():
            with self.subTest(inventario=nombre), self.assertRaises(ValueError):
                guardado.archivos_del_inventario(documento)
        with mock.patch.object(guardado, "MAX_ARCHIVOS", 1), self.assertRaises(ValueError):
            guardado.archivos_del_inventario(valido)
        with mock.patch.object(guardado, "MAX_TOTAL_BYTES", 5), self.assertRaises(ValueError):
            guardado.archivos_del_inventario(valido)

    def test_los_tramos_guardados_caducan_a_la_semana_y_volver_a_guardarlos_no_los_rejuvenece(self) -> None:
        """El control lleva la fecha de su primer guardado: pasados siete días se descarta y se compone todo."""
        entero = self._entero()
        with self.assertRaises(CorteDelMotor):
            self._ciclo("cortado", 0, cortar_en=2)
        clave = self._clave()
        control = json.loads(self.almacen.controles[clave])
        ahora = datetime.now(UTC)
        self.assertLess(abs((ahora - guardado.instante(control["guardadoEn"])).total_seconds()), 600)

        def fechar(hace: timedelta) -> str:
            control["guardadoEn"] = (ahora - hace).isoformat(timespec="seconds").replace("+00:00", "Z")
            self.almacen.controles[clave] = guardado.canonico(control)
            return control["guardadoEn"]

        self.assertFalse(
            guardado.caducado({"guardadoEn": "2026-11-20T10:00:00Z"}, datetime(2026, 11, 27, 10, tzinfo=UTC))
        )
        self.assertTrue(
            guardado.caducado({"guardadoEn": "2026-11-20T10:00:00Z"}, datetime(2026, 11, 27, 10, 0, 1, tzinfo=UTC))
        )
        self.assertTrue(guardado.caducado({"guardadoEn": "2026-11-20T10:00:00Z"}, datetime(2026, 11, 19, tzinfo=UTC)))

        fechar(timedelta(days=8))
        directorio = self._trabajo("caducado")
        self.eventos.clear()
        entorno = punto_de_retorno.retomar(reserva(1), directorio, {"baseOperativa": BASE}, self.almacen)
        descartado = self._evento("descartado", "composicion")
        self.assertEqual(descartado["motivo"], punto_de_retorno.CADUCADO)
        self.assertEqual(descartado["guardadoEn"], control["guardadoEn"])
        self.assertEqual(entorno, {})
        self.assertEqual(list((directorio / punto_de_retorno.CARPETA_DE_TRAMOS).iterdir()), [])

        # Un control sin fecha no acredita su antigüedad: no se usa.
        self.almacen.controles[clave] = guardado.canonico({c: v for c, v in control.items() if c != "guardadoEn"})
        self.eventos.clear()
        punto_de_retorno.retomar(reserva(2), self._trabajo("sin-fecha"), {"baseOperativa": BASE}, self.almacen)
        self.assertEqual(self._evento("descartado", "composicion")["motivo"], punto_de_retorno.NO_VERIFICABLE)

        # Dentro de la semana se retoma; si ese trabajo se corta y vuelve a guardar, la fecha sigue siendo la primera.
        primera = fechar(timedelta(days=6))
        with self.assertRaises(CorteDelMotor):
            self._ciclo("retomado-y-cortado", 3, cortar_en=1)
        self.assertEqual(self._evento("retomado", "composicion")["conResultado"], ["barcelonactiva", "claude_academy"])
        vuelto_a_guardar = json.loads(self.almacen.controles[clave])
        self.assertEqual((vuelto_a_guardar["runId"], vuelto_a_guardar["guardadoEn"]), ("103", primera))

        # Un día después, los mismos tramos ya tienen más de una semana: el ciclo compone todo y da lo mismo.
        fechar(timedelta(days=7, seconds=5))
        directorio, hecho = self._ciclo("tras-la-semana", 4)
        self.assertEqual((hecho["academy"], hecho["cibernarium"]), (1, 2))
        self._exigir_igual_al_entero(directorio / "candidato", entero)

    def _tabla_de_prueba(self, directorio: Path, *, con_resultado: bool) -> None:
        carpeta = directorio / punto_de_retorno.CARPETA_DE_TRAMOS
        carpeta.mkdir(exist_ok=True)
        partida = tramos_de_composicion.identidad(directorio / "candidato" / almacen_catalogo.RUTA)
        fila = {
            "fuente": "claude_academy",
            "tipo": tramos_de_composicion.VALIDADO,
            "firma": "f" * 64,
            "desde": partida,
            "hasta": "e" * 64 if con_resultado else partida,
            "carpeta": "tramo0001" if con_resultado else None,
            "corte": cursos.CORTE,
        }
        tramos_de_composicion.escribir_tabla(carpeta, [fila])

    def test_un_ciclo_publicado_o_que_no_cambio_el_catalogo_ni_espera_a_la_vigilancia_ni_guarda(self) -> None:
        """Al salir del motor solo se guarda si quedan tramos con resultado sobre el mismo almacén de partida."""
        vigilancia_lenta = 3.0

        def vigilar(*_: object) -> None:
            # Una vigilancia que tarda en terminar y no está guardando: nadie tiene por qué esperarla.
            time.sleep(vigilancia_lenta)

        def salir(nombre: str, *, con_resultado: bool, publicar: bool) -> tuple[float, int]:
            directorio = self._trabajo(nombre)
            self.eventos.clear()
            with (
                mock.patch.object(punto_de_retorno, "_vigilar_tramos", vigilar),
                mock.patch.object(punto_de_retorno, "guardar_tramos") as guardar,
            ):
                with punto_de_retorno.conservar(reserva(0), directorio, BASE, self.almacen):
                    self._tabla_de_prueba(directorio, con_resultado=con_resultado)
                    if publicar:
                        validacion = directorio / "candidato" / almacen_catalogo.RUTA / "validacion.json"
                        validacion.write_bytes(validacion.read_bytes() + b" ")
                    salida = time.monotonic()
                return time.monotonic() - salida, guardar.call_count

        tardanza, guardados = salir("sin-cambios", con_resultado=False, publicar=False)
        self.assertEqual(guardados, 0)
        self.assertLess(tardanza, vigilancia_lenta / 2)
        self.assertEqual([e for e in self.eventos if e.get("parte") == "composicion"], [])

        tardanza, guardados = salir("publicado", con_resultado=True, publicar=True)
        self.assertEqual(guardados, 0)
        self.assertLess(tardanza, vigilancia_lenta / 2)
        self.assertEqual(self._evento("sin-guardar", "composicion")["motivo"], punto_de_retorno.PAQUETE_PUBLICADO)

        # Con tramos con resultado sobre el mismo almacén de partida sí espera a la vigilancia y guarda.
        tardanza, guardados = salir("por-guardar", con_resultado=True, publicar=False)
        self.assertEqual(guardados, 1)
        self.assertGreaterEqual(tardanza, vigilancia_lenta / 2)

    def test_la_salida_del_ambito_del_motor_no_falla_por_anotar_lo_usado_ni_por_un_guardado_en_curso(self) -> None:
        """Un `uso.json` con otra forma o un fallo al anotar no cambian la salida; el error del motor sale tal cual.

        Raises:
            CorteDelMotor: Dentro del ámbito del supervisor, que la prueba espera.
        """
        directorio = self._trabajo("uso")
        carpeta = directorio / punto_de_retorno.CARPETA_DE_TRAMOS
        carpeta.mkdir()
        (carpeta / tramos_de_composicion.USO).write_text('{"version":1,"retomados":7,"aplicados":{"a":1}}')
        punto_de_retorno._anotar_uso(directorio)
        self.assertEqual(
            self._evento("usado", "composicion"),
            {"estado": "usado", "parte": "composicion", "retomados": [], "aplicados": [], "desde": None},
        )
        with mock.patch.object(punto_de_retorno, "_anotar_uso", side_effect=RuntimeError("diario")) as anotar:
            with punto_de_retorno.conservar(reserva(0), directorio, BASE, self.almacen):
                pass
            with (
                self.assertRaises(CorteDelMotor),
                punto_de_retorno.conservar(reserva(0), directorio, BASE, self.almacen),
            ):
                raise CorteDelMotor
            self.assertEqual(anotar.call_count, 2)

        # Un guardado de la vigilancia que el fin del motor encuentra en curso no hace ninguna petición más.
        with self.assertRaises(CorteDelMotor):
            self._ciclo("cortado", 0, cortar_en=2)
        cortado = self.trabajos / "cortado"
        vigente = self.almacen.controles[self._clave()]
        (cortado / punto_de_retorno.CARPETA_DE_TRAMOS / guardado.SUBIDOS).unlink()
        basta = threading.Event()
        basta.set()
        partida = tramos_de_composicion.identidad(cortado / "candidato" / almacen_catalogo.RUTA)
        self.eventos.clear()
        with mock.patch.object(self.almacen, "guardar", side_effect=AssertionError("El motor ya terminó")):
            punto_de_retorno.guardar_tramos(reserva(5), cortado, partida, self.almacen, basta)
        self.assertEqual(self._evento("sin-guardar", "composicion")["motivo"], punto_de_retorno.MOTOR_TERMINADO)
        self.assertEqual(self.almacen.controles[self._clave()], vigente)

    def test_el_codigo_de_la_composicion_solo_cambia_con_el_codigo_del_que_depende_un_tramo(self) -> None:
        """Cursos, lo común y las versiones de Python y de sus dependencias lo cambian; lo demás, no."""
        mock.patch.stopall()
        rutas = [
            "plataforma_datos/cursos/componer_catalogo.py",
            "plataforma_datos/comun/nucleo.py",
            "plataforma_datos/orquestacion/sustitucion.py",
            "config/dependencias-python.lock.json",
            ".python-version",
            "plataforma_datos/orquestacion/actualizar.py",
            "plataforma_datos/mercado/fuentes/epa/lector.py",
            "plataforma_datos/cursos/pruebas/test_componer_catalogo.py",
            "docs/actualizacion-remota.md",
        ]

        def firma(cambiada: str | None) -> str:
            filas = [f"100644 blob {('2' if ruta == cambiada else '1') * 40}\t{ruta}" for ruta in rutas]
            with mock.patch.object(punto_de_retorno.subprocess, "check_output", return_value="\0".join(filas).encode()):
                return punto_de_retorno.codigo_de_la_composicion(reserva(0))

        cambian = [ruta for ruta in rutas if firma(ruta) != firma(None)]
        self.assertEqual(cambian, rutas[:5])


class PuntoDeRetornoDeLasEntradas(unittest.TestCase):
    """El lote sellado antes del paquete se retoma solo, en serie y en paralelo, con su fecha original."""

    def setUp(self) -> None:
        """Un trabajo que admite `tich`, sella su lote y se corta después, sobre el almacén privado de disco."""
        self.fixture = fixture_lotes.PruebaLotesDeEntradas()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.trabajo = self.fixture.caso.base / "trabajos"
        self.trabajo.mkdir()
        self.base_sellada, identidad = self.fixture._copia_base()
        self.base = {"revisionCodigo": identidad.revision_base, "sha256Manifiesto": identidad.sha256_base}
        self.almacen = self.fixture.caso.almacen
        self.lectores = dict.fromkeys(reanudar._FUENTES, "3" * 64)
        self.eventos: list[dict] = []
        self.ahora = AHORA
        self.admitido = b'{"anio":"2027"}'
        for parche in (
            mock.patch.object(reanudar, "_codigo_de_lectores", side_effect=lambda _: self.lectores),
            mock.patch.object(reanudar, "segundos_hasta_la_hora_limite", return_value=9000),
            mock.patch.object(
                punto_de_retorno.diario,
                "anotar",
                side_effect=lambda fase, estado, **datos: self.eventos.append({"estado": estado, **datos}),
            ),
        ):
            parche.start()
            self.addCleanup(parche.stop)
        for modulo in (reanudar, punto_de_retorno):
            reloj = mock.patch.object(modulo, "datetime", wraps=datetime)
            reloj.start().now.side_effect = lambda *_: self.ahora
            self.addCleanup(reloj.stop)
        self._primer_trabajo()

    def _primer_trabajo(self) -> None:
        """Admite `tich` con su consulta registrada, sella el lote y se corta en la composición, sin recibo.

        Raises:
            CorteDelMotor: Dentro del ámbito del supervisor, que la prueba espera.
        """
        primero = self.trabajo / "primero"
        raiz = primero / "candidato"
        shutil.copytree(self.fixture.caso.raiz, raiz)
        (raiz / "var/actualizacion/ejecuciones").mkdir(parents=True, exist_ok=True)
        (raiz / carpetas(TICH)[2] / "tich.json").write_bytes(self.admitido)
        shutil.copytree(self.base_sellada, primero / "generacion-base")
        observada = datetime.fromisoformat(OBSERVADA)
        self.ciclo_original = comprobaciones_remotas.iniciar_ciclo(raiz, observada, "manual")
        comprobaciones_remotas.iniciar_fuente(raiz, self.ciclo_original, "tich", ("tich",), observada, remoto=True)
        recibo = evidencia()
        recibo.update(fuente="tich", comienzo_utc=OBSERVADA, fin_utc=OBSERVADA)
        recibo["peticiones"][0]["completado_utc"] = OBSERVADA
        comprobaciones_remotas.terminar_fuente(
            raiz,
            self.ciclo_original,
            "tich",
            observada + timedelta(seconds=1),
            resultado="comprobada",
            evidencia=recibo,
            comprobados=("tich",),
        )
        configuracion = reserva(0)
        configuracion.solicitud_id = fixture_lotes.IDENTIDAD.solicitud_id
        with (
            self.assertRaises(CorteDelMotor),
            punto_de_retorno.conservar(configuracion, primero, self.base, self.almacen),
        ):
            reanudar.marcar_y_esperar(
                primero / reanudar.PUNTO_DE_CORTE, {"tich": actualizar.ResultadoDelModulo("verde")}
            )
            raise CorteDelMotor

    def _retomar(self, nombre: str, numero: int = 1, accion: str | None = None) -> tuple[Path, dict[str, str]]:
        directorio = self.trabajo / nombre
        directorio.mkdir()
        shutil.copytree(self.base_sellada, directorio / "generacion-base")
        self.eventos.clear()
        referencia = {"baseOperativa": self.base, "trabajo": None}
        configuracion = reserva(numero)
        configuracion.accion = accion or configuracion.accion
        return directorio, punto_de_retorno.retomar(configuracion, directorio, referencia, self.almacen)

    def test_una_accion_forzada_no_retoma_entradas_de_fuentes_y_las_demas_si(self) -> None:
        """`actualizar-datos` y `actualizar-cursos` leen sin esperar la cadencia: no reutilizan otra consulta."""
        forzadas = {a for a in candidato.ACCIONES if candidato.opciones_de_la_accion(a).forzar_comprobaciones}
        self.assertEqual(forzadas, {"actualizar-datos", "actualizar-cursos"})
        for accion in sorted(candidato.ACCIONES):
            with self.subTest(accion=accion):
                directorio, entorno = self._retomar(f"accion-{accion}", accion=accion)
                plan = directorio / reanudar.CARPETA
                if accion in forzadas:
                    self.assertFalse(plan.exists())
                    self.assertEqual(
                        self.eventos,
                        [{"estado": "descartado", "parte": "entradas", "motivo": punto_de_retorno.ACCION_FORZADA}],
                    )
                    self.assertEqual(entorno, {})
                else:
                    self.assertTrue((plan / "tich/entrada.json").is_file())
                    self.assertEqual(self.eventos[0]["fuentes"], {"tich": OBSERVADA})
                    self.assertIn(punto_de_retorno.HORA_LIMITE, entorno)
        # La lista del supervisor es la del motor: una acción forzada nueva no puede quedar fuera.
        self.assertEqual(set(punto_de_retorno.ACCIONES_FORZADAS), forzadas)

    def test_el_siguiente_ciclo_no_descarga_lo_admitido_ni_en_serie_ni_en_paralelo(self) -> None:
        """La entrada entra con su fecha y su ciclo originales, y ninguna orden de la fuente se ejecuta."""
        for en_paralelo in (False, True):
            with self.subTest(en_paralelo=en_paralelo):
                directorio, entorno = self._retomar(f"segundo-{en_paralelo}")
                plan = directorio / reanudar.CARPETA
                entrada = json.loads((plan / "tich/entrada.json").read_bytes())
                self.assertEqual((entrada["runId"], entrada["observadoEn"]), ("100", OBSERVADA))
                self.assertEqual((plan / "contenido" / carpetas(TICH)[2] / "tich.json").read_bytes(), self.admitido)
                self.assertTrue((plan / "lectores.json").is_file())
                self.assertIn(punto_de_retorno.HORA_LIMITE, entorno)
                self.assertEqual(self.eventos[0]["fuentes"], {"tich": OBSERVADA})
                raiz, area = directorio / "candidato", directorio / "area"
                for copia in (raiz, area):
                    shutil.copytree(directorio / "generacion-base" / "contenido", copia)
                ciclo_nuevo = comprobaciones_remotas.iniciar_ciclo(raiz, AHORA, "manual")
                opciones = actualizar.Opciones(entradas_recuperadas=plan, en_paralelo=en_paralelo, pausa=0)
                actualizar._comprobar_opciones(opciones)
                ejecutor = mock.Mock(side_effect=AssertionError("La consulta ya ocurrió"))
                with mock.patch.object(actualizar, "MODULOS", (TICH,)):
                    _, resultados = actualizar.ejecutar_modulos(raiz, area, ejecutor, opciones)
                ejecutor.assert_not_called()
                self.assertEqual(resultados["tich"].veredicto, actualizar.VERDE)
                self.assertEqual((raiz / carpetas(TICH)[2] / "tich.json").read_bytes(), self.admitido)
                registro = comprobaciones_remotas.leer_registro(raiz)
                self.assertEqual(registro["ultimo_ciclo"]["id"], ciclo_nuevo)
                self.assertEqual(registro["fuentes"]["tich"]["ciclo"], self.ciclo_original)
                self.assertEqual(registro["fuentes"]["tich"]["evidencia"]["fin_utc"], OBSERVADA)
                punto_de_retorno._anotar_uso(directorio)
                self.assertEqual(self.eventos[-1]["fuentes"], ["tich"])
                self.assertEqual(self.eventos[-1]["repetidas"], [])

    def test_otro_dia_dentro_de_la_cadencia_se_retoma_y_fuera_de_ella_se_descarta(self) -> None:
        """`tich` se consulta cada 30 días: al día siguiente vale, con su fecha real; caducada, se descarga."""
        self.ahora = AHORA + timedelta(days=1)
        directorio, _ = self._retomar("al-dia-siguiente")
        entrada = json.loads((directorio / reanudar.CARPETA / "tich/entrada.json").read_bytes())
        self.assertEqual(entrada["observadoEn"], OBSERVADA)

        self.assertTrue(punto_de_retorno.entrada_vigente("tich", OBSERVADA, AHORA + timedelta(days=29)))
        self.assertFalse(punto_de_retorno.entrada_vigente("tich", OBSERVADA, AHORA + timedelta(days=30)))
        self.assertTrue(punto_de_retorno.entrada_vigente("fundae", OBSERVADA, AHORA))
        self.assertFalse(punto_de_retorno.entrada_vigente("fundae", OBSERVADA, AHORA + timedelta(days=1)))
        self.assertFalse(punto_de_retorno.entrada_vigente("tich", OBSERVADA, AHORA - timedelta(days=1)))

        with mock.patch.object(punto_de_retorno, "entrada_vigente", return_value=False):
            directorio, entorno = self._retomar("caducada", 2)
        self.assertEqual(
            self.eventos[0],
            {
                "estado": "descartado",
                "parte": "entradas",
                "motivo": punto_de_retorno.ENTRADAS_CADUCADAS,
                "descartadas": {"tich": punto_de_retorno.ENTRADAS_CADUCADAS},
            },
        )
        self.assertFalse((directorio / reanudar.CARPETA).exists())
        self.assertNotIn(punto_de_retorno.HORA_LIMITE, entorno)

    def test_un_lector_distinto_otra_base_o_la_misma_reserva_no_retoman_nada(self) -> None:
        """Cada incompatibilidad deja su motivo cerrado y ningún plan: el motor descarga como siempre."""
        self.lectores = dict.fromkeys(reanudar._FUENTES, "4" * 64)
        directorio, _ = self._retomar("otro-lector")
        self.assertEqual(self.eventos[0]["motivo"], punto_de_retorno.CODIGO_DISTINTO)
        self.assertFalse((directorio / reanudar.CARPETA).exists())
        self.lectores = dict.fromkeys(reanudar._FUENTES, "3" * 64)

        directorio, _ = self._retomar("misma-reserva", 0)
        self.assertEqual(
            [e["motivo"] for e in self.eventos], [punto_de_retorno.MISMA_RESERVA, punto_de_retorno.SIN_PUNTO]
        )

        self.base = {"revisionCodigo": "5" * 40, "sha256Manifiesto": "6" * 64}
        directorio, entorno = self._retomar("otra-base", 3)
        self.assertEqual(
            (self.eventos[0]["estado"], self.eventos[0]["motivo"]), ("ausente", punto_de_retorno.SIN_PUNTO)
        )
        self.assertFalse((directorio / reanudar.CARPETA).exists())
        self.assertEqual(entorno, {})

    def test_los_lotes_que_se_bajan_tienen_tope_y_una_recuperacion_lenta_cuenta_contra_el_motor(self) -> None:
        """Pasado el tope de lotes no se lee ninguno más, y el tiempo gastado sin retomar nada sale del motor."""
        with mock.patch.object(punto_de_retorno, "MAX_LOTES", 0):
            directorio, entorno = self._retomar("sin-lotes")
        self.assertEqual(
            (self.eventos[0]["estado"], self.eventos[0]["motivo"]), ("ausente", punto_de_retorno.SIN_PUNTO)
        )
        self.assertFalse((directorio / reanudar.CARPETA).exists())
        self.assertNotIn(punto_de_retorno.HORA_LIMITE, entorno)
        with (
            mock.patch.object(punto_de_retorno, "MAX_LOTES", 0),
            mock.patch.object(punto_de_retorno, "RETOMAR_CUENTA_DESDE_S", 0),
        ):
            _, entorno = self._retomar("lenta", 2)
        limite = int(entorno[punto_de_retorno.HORA_LIMITE])
        self.assertLessEqual(abs(limite - time.time() - ejecutor_operativo.PLAZO_CANDIDATO_S), 5)

    def test_un_lote_que_el_almacen_no_devuelve_integro_no_se_usa(self) -> None:
        """Si falta la base sellada con que se selló el lote, se descarta como no verificable y no queda plan."""
        directorio = self.trabajo / "sin-base"
        directorio.mkdir()
        referencia = {"baseOperativa": self.base, "trabajo": None}
        entorno = punto_de_retorno.retomar(reserva(1), directorio, referencia, self.almacen)
        self.assertEqual(self.eventos[-1]["motivo"], punto_de_retorno.NO_VERIFICABLE)
        self.assertFalse((directorio / reanudar.CARPETA).exists())
        self.assertEqual(entorno, {})
        self.assertFalse((directorio / "candidato" / almacen_catalogo.RUTA).exists())


class PuntoDeRetornoEnElEjecutor(unittest.TestCase):
    """El supervisor real retoma antes del motor, le pasa el plan y la carpeta, y guarda al salir, falle o no."""

    def setUp(self) -> None:
        """El trabajo operativo de las pruebas del ejecutor, con su motor doblado, y los pasos del punto anotados."""
        self.caso = test_ejecutor_operativo.PruebaEjecutorOperativo()
        self.caso.setUp()
        self.addCleanup(self.caso.doCleanups)
        self.motor: dict = {}
        self.pasos: list[str] = []
        proceso = self.caso.proceso

        def espiar(orden: list[str], cwd: Path, plazo: float, entorno: dict) -> object:
            if "plataforma_datos.orquestacion.candidato" in orden:
                self.pasos.append("motor")
                self.motor.update(orden=list(orden), entorno=dict(entorno))
                if self.falla_el_motor:
                    raise ejecutor_operativo.subprocess.TimeoutExpired(orden, plazo)
            return proceso(orden, cwd, plazo, entorno)

        def retomar(_configuracion: object, directorio: Path, *_resto: object) -> dict[str, str]:
            self.pasos.append("retomar")
            if self.hay_entradas:
                plan = directorio / reanudar.CARPETA
                plan.mkdir()
                (plan / "lectores.json").write_text("{}")
            return {}

        self.falla_el_motor = False
        self.hay_entradas = True
        self.queda_por_guardar = True
        for parche in (
            mock.patch.object(ejecutor_operativo, "ejecutar_con_plazo", side_effect=espiar),
            mock.patch.object(punto_de_retorno, "retomar", side_effect=retomar),
            mock.patch.object(punto_de_retorno, "_queda_por_guardar", side_effect=lambda *_: self.queda_por_guardar),
            mock.patch.object(punto_de_retorno, "guardar_tramos", side_effect=lambda *_: self.pasos.append("guardar")),
        ):
            parche.start()
            self.addCleanup(parche.stop)

    def _trabajo(self) -> Path:
        return self.caso.trabajo / f"run-{self.caso.config.run_id}-1"

    def test_el_motor_recibe_el_plan_de_entradas_y_la_carpeta_de_tramos_y_al_salir_se_guarda(self) -> None:
        """Un ciclo cualquiera, con las fuentes en paralelo: retoma solo, sin que nadie pida reanudar entradas."""
        self.caso.config = replace(self.caso.config, en_paralelo=True)
        self.assertFalse(self.caso.config.reanudar_entradas)
        self.assertEqual(self.caso.ejecutar()["resultado"], "validado")
        self.assertEqual(self.pasos, ["retomar", "motor", "guardar"])
        orden = self.motor["orden"]
        plan = orden[orden.index("--entradas-recuperadas") + 1]
        self.assertEqual(Path(plan), self._trabajo() / reanudar.CARPETA)
        self.assertIn("--en-paralelo", orden)
        carpeta = self.motor["entorno"][tramos_de_composicion.VARIABLE]
        self.assertEqual(Path(carpeta), self._trabajo() / punto_de_retorno.CARPETA_DE_TRAMOS)

    def test_sin_tramos_por_guardar_el_supervisor_no_guarda_al_salir_del_motor(self) -> None:
        """Un ciclo publicado o que no cambió el catálogo sale del motor sin gastar tiempo en el punto de retorno."""
        self.queda_por_guardar = False
        self.assertEqual(self.caso.ejecutar()["resultado"], "validado")
        self.assertEqual(self.pasos, ["retomar", "motor"])

    def test_sin_entradas_que_retomar_el_motor_no_recibe_plan(self) -> None:
        """Sin plan, el motor descarga como siempre; la carpeta de los tramos se le pasa igual."""
        self.hay_entradas = False
        self.assertEqual(self.caso.ejecutar()["resultado"], "validado")
        self.assertNotIn("--entradas-recuperadas", self.motor["orden"])
        self.assertIn(tramos_de_composicion.VARIABLE, self.motor["entorno"])

    def test_si_el_supervisor_corta_el_motor_por_su_plazo_tambien_se_guarda(self) -> None:
        """El corte por tiempo sale como error del trabajo, pero antes pasa por el guardado."""
        self.falla_el_motor = True
        with self.assertRaises(ejecutor_operativo.ErrorEjecucionOperativa):
            self.caso.ejecutar()
        self.assertEqual(self.pasos, ["retomar", "motor", "guardar"])


if __name__ == "__main__":
    unittest.main()
