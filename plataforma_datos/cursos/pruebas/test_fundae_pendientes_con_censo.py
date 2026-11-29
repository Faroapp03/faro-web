"""FUNDAE sin red: un ciclo pendiente con censo de Digitalízate se evalúa hasta el fin de su última captura.

Cada ciclo conserva los tres índices y el censo (las dos listas de proveedores y sus fichas, pedidas después de los
índices) con el escritor de procedencia del canal, y se prepara y se admite; la composición, la entrega y el registro
de vigencia son los reales. Un ciclo cuyo paquete no llegó a instalarse entra en la composición siguiente con su corte
propio: si ese corte no llegara a sus fichas, la vigencia rechazaría sus observaciones o las de sus altas («Intento/
comprobación invertido o posterior a ahora») en el tramo `pendiente-fundae`. Cada caso se compara
con una copia de la instalación en la que el mismo ciclo sí se instaló a tiempo.
"""

import contextlib
import copy
import hashlib
import io
import json
import shutil
import unittest
from pathlib import Path
from unittest.mock import patch

from plataforma_datos.comun.nucleo import Carpetas
from plataforma_datos.cursos import almacen_catalogo as almacen
from plataforma_datos.cursos import operacion_fuente, panel_catalogo
from plataforma_datos.cursos import registro_vigencia as registro
from plataforma_datos.cursos.fuentes.fundae import actualizacion as fundae
from plataforma_datos.cursos.fuentes.fundae import censo_digitalizate, conocidos
from plataforma_datos.cursos.pruebas import test_censo_digitalizate as censo_prueba
from plataforma_datos.cursos.pruebas import test_fundae_fallos_por_unidad as fallos
from plataforma_datos.cursos.pruebas.test_fundae_ediciones import conservar
from plataforma_datos.orquestacion import admision as admision_fuentes

DIA = "2026-10-23"
# El proveedor de las dos unidades admitidas (fundae:1:1 y fundae:1:2) y el del recorte real (78), aún sin unidades.
CONOCIDO, NUEVO = 7, 78
# El «Curso» real del proveedor 78: su alta.
ALTA = censo_prueba.CURSO_REAL
ALTA_ID = f"fundae:1:{ALTA}"
RECURSOS = {CONOCIDO: (1, 2), NUEVO: (ALTA,)}
# El buscador del catálogo 1 lista los recursos de los dos proveedores: nada contradice al censo.
INDICE = {
    "respuesta": [
        {"idRecursoFormativoBuscador": n + 1, "idRecursoFormativo": r, "idCatalogo": 1}
        for n, r in enumerate((*RECURSOS[CONOCIDO], ALTA))
    ]
}
# Las observaciones de cada unidad se leen hasta el final del día de la prueba.
HASTA = "2026-10-24T00:00:00Z"


def instante(hora: str, segundo: int) -> str:
    """El instante UTC del día de la prueba.

    Returns:
        `DIA`T`hora`:`segundo`Z.
    """
    return f"{DIA}T{hora}:{segundo:02d}Z"


def ficha(proveedor: int) -> dict:
    """La ficha del recorte real con los recursos de ese proveedor, todos «Curso» sin baja.

    Returns:
        La respuesta de la ficha.
    """
    dato = censo_prueba.ficha(*(censo_prueba.recurso(r) for r in RECURSOS[proveedor]))
    dato["respuesta"]["idEmpresaDigitalizate"] = proveedor
    return dato


class PendientesConCensoPruebas(unittest.TestCase):
    """Instalación con catálogo admitido y una copia suya en la que cada ciclo se instala a tiempo."""

    def setUp(self) -> None:
        """Instala el catálogo de entrada, bloquea el transporte y aplica un primer ciclo sin censo."""
        self.base = fallos.PendientesFundaePruebas()
        self.base.setUp()
        self.addCleanup(self.base.doCleanups)
        self.raiz = self.base.raiz
        self.a_tiempo = self.base.caso.raiz / "a tiempo"
        self.ciclo(self.raiz, "10:00")
        self.base.componer(self.raiz, f"{DIA}T10:05:00Z")
        shutil.copytree(self.raiz, self.a_tiempo)

    def censo(self, original: Path, hora: str, fichas: dict[int, int]) -> dict:
        """Pide el censo con el lector del canal: listas en los segundos 2 y 3 y cada ficha en el suyo.

        Returns:
            El documento del censo, con sus capturas conservadas en `original`.
        """
        activa = [
            {**copy.deepcopy(censo_prueba.RECORTE["empresas"][0]), "idEmpresaDigitalizate": p}
            | {"numeroCursos": len(RECURSOS[p])}
            for p in fichas
        ]
        respuestas = {
            censo_digitalizate.EMPRESAS: (activa, 2),
            censo_digitalizate.EMPRESAS_BAJA: (censo_prueba.BAJAS["empresas_baja"], 3),
            **{censo_digitalizate.url_detalle(p): (ficha(p), s) for p, s in fichas.items()},
        }

        def recibir(url: str, carpeta: Path) -> dict:
            dato, segundo = respuestas[url]
            return conservar(carpeta, url, dato, 200, instante(hora, segundo))

        return censo_digitalizate.consultar(original, recibir, {CONOCIDO})

    def ciclo(self, raiz: Path, hora: str, fichas: dict[int, int] | None = None) -> None:
        """Conserva los tres índices y, si se dan fichas, el censo de una consulta; la prepara y la admite.

        Args:
            raiz: Instalación consultada.
            hora: Hora UTC de la consulta (HH:MM); los índices terminan en su segundo 1.
            fichas: Segundo en que termina la ficha de cada proveedor activo; sin ellas, el ciclo no lleva censo.
        """
        original, _, _ = operacion_fuente.rutas_de_la_fuente("fundae", raiz)
        rx = self.base.caso.rx
        rx.raiz = original
        datos = {**rx.datos, "digitalizate": INDICE}
        auxiliares = {
            n: rx.captura(n, datos[n], inicio=instante(hora, 0), fin=instante(hora, 1))
            for n in ("catalogos", "digitalizate", "subvencionada")
        }
        censo = None if fichas is None else self.censo(original, hora, fichas)
        procedencia = original / "procedencia.json"
        anterior = json.loads(procedencia.read_bytes()) if procedencia.exists() else {}
        operacion_fuente.guardar_capturas_de_fuente(original, "fundae", [], anterior, auxiliares, censo=censo)

        def carpetas(id: str) -> Carpetas:
            return Carpetas(*operacion_fuente.rutas_de_la_fuente(id, raiz))

        with (
            patch.object(operacion_fuente, "RAIZ", raiz),
            patch.object(admision_fuentes, "carpetas", carpetas),
            patch.object(admision_fuentes, "ruta_del_conjunto", lambda id: carpetas(id).validado / f"{id}.json"),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            operacion_fuente.preparar("fundae", raiz=raiz)
            operacion_fuente.validar("fundae", raiz=raiz)

    def quedar_pendiente(self, hora: str, fichas: dict[int, int], corte: str) -> dict:
        """Admite el ciclo en las dos instalaciones; en la principal su paquete se compone y se descarta.

        En la copia `a_tiempo` se compone e instala con ese corte, como habría sido sin el paquete fallido.

        Returns:
            El conjunto admitido en la instalación principal.
        """
        for raiz in (self.raiz, self.a_tiempo):
            self.ciclo(raiz, hora, fichas)
        admitido = operacion_fuente.leer_validado("fundae", self.raiz)
        descartada = self.base.caso.raiz / "ciclo descartado"
        shutil.copytree(self.raiz, descartada)
        self.base.componer(descartada, corte)
        shutil.rmtree(descartada)
        self.base.componer(self.a_tiempo, corte)
        return admitido

    def componer_las_dos(self, corte: str) -> None:
        """Compone e instala en la instalación principal y en la copia, sin red."""
        for raiz in (self.raiz, self.a_tiempo):
            self.base.componer(raiz, corte)

    @staticmethod
    def snapshot(raiz: Path) -> Path:
        """La instantánea instalada.

        Returns:
            Ruta de su SQLite.
        """
        return almacen.solicitud(raiz / almacen.RUTA).snapshot.ruta

    def fines(self, raiz: Path, id: str) -> set[tuple[str, str]]:
        """Fin y resultado de cada observación registrada de la unidad instalada.

        Returns:
            Pares (terminado_el, resultado).
        """
        observaciones = registro.observaciones_hasta(self.snapshot(raiz), tipo="recurso", id=id, corte=HASTA)
        return {(o["terminado_el"], o["resultado"]) for o in observaciones}

    @staticmethod
    def panel(raiz: Path, corte: str) -> dict[str, dict]:
        """Lee el panel privado de la instalación.

        Returns:
            Filas por unidad.
        """
        solicitud = almacen.solicitud(raiz / almacen.RUTA)
        sha = hashlib.sha256(solicitud.validacion_destino.read_bytes()).hexdigest()
        return {f["id"]: f for f in panel_catalogo.desde_admision(solicitud, sha, corte_utc=corte)["unidades"]}

    def comprobar_como_a_tiempo(self, ids: tuple[str, ...], corte: str) -> None:
        """Las unidades quedan con las mismas observaciones, la misma evaluación y la misma fila del panel."""
        pendiente, a_tiempo = self.panel(self.raiz, corte), self.panel(self.a_tiempo, corte)
        for id in ids:
            with self.subTest(id=id):
                self.assertEqual(self.fines(self.raiz, id), self.fines(self.a_tiempo, id))
                evaluacion = registro.consultar_unidad(self.snapshot(self.raiz), tipo="recurso", id=id)["evaluacion"]
                self.assertIsNotNone(evaluacion)
                self.assertEqual(
                    evaluacion,
                    registro.consultar_unidad(self.snapshot(self.a_tiempo), tipo="recurso", id=id)["evaluacion"],
                )
                self.assertEqual(pendiente[id]["decision"], a_tiempo[id]["decision"])
                self.assertEqual(pendiente[id], a_tiempo[id])
        self.assertEqual(operacion_fuente.leer_pendientes("fundae", self.raiz), [])

    def test_pendiente_con_censo_se_evalua_hasta_la_ficha_de_su_proveedor(self) -> None:
        """Índices en el segundo 1, listas en el 2 y el 3, ficha del proveedor conocido en el 10: corte en el 10."""
        apartado = self.quedar_pendiente("10:30", {CONOCIDO: 10}, f"{DIA}T10:35:00Z")
        self.assertTrue(apartado["censo"]["completo"])
        self.assertEqual(apartado["censo"]["altas"], [])
        for raiz in (self.raiz, self.a_tiempo):
            self.ciclo(raiz, "11:00", {CONOCIDO: 10})
        pendientes = operacion_fuente.leer_pendientes("fundae", self.raiz)
        # La composición aplica el pendiente sin que la vigencia rechace la observación de su ficha.
        self.componer_las_dos(f"{DIA}T11:30:00Z")
        self.assertEqual(pendientes, [(f"{DIA}T10:30:10Z", apartado)])
        for id in fallos.DIGITALIZATE:
            self.assertIn((f"{DIA}T10:30:10Z", "correcta"), self.fines(self.raiz, id))
        self.comprobar_como_a_tiempo(fallos.DIGITALIZATE, f"{DIA}T11:30:00Z")

    def test_pendiente_con_un_alta_de_una_ficha_posterior(self) -> None:
        """Un proveedor nuevo con su ficha en el segundo 20 y un «Curso» nuevo: el alta entra con su evaluación."""
        apartado = self.quedar_pendiente("10:30", {CONOCIDO: 10, NUEVO: 20}, f"{DIA}T10:35:00Z")
        self.assertEqual(apartado["censo"]["altas"], [ALTA])
        # Las observaciones del conjunto terminan en el segundo 10; solo la ficha del alta llega al 20.
        self.assertEqual(
            {f["observacion"]["terminado_el"] for f in apartado["observaciones_catalogo"]}, {f"{DIA}T10:30:10Z"}
        )
        for raiz in (self.raiz, self.a_tiempo):
            self.ciclo(raiz, "11:00", {CONOCIDO: 10, NUEVO: 20})
        pendientes = operacion_fuente.leer_pendientes("fundae", self.raiz)
        # La composición da el alta del pendiente sin que la vigencia rechace la observación de su ficha.
        self.componer_las_dos(f"{DIA}T11:30:00Z")
        self.assertEqual(pendientes, [(f"{DIA}T10:30:20Z", apartado)])
        evaluacion = registro.consultar_unidad(self.snapshot(self.raiz), tipo="recurso", id=ALTA_ID)["evaluacion"]
        self.assertIsNotNone(evaluacion)
        self.assertEqual(evaluacion["entradas"]["oferta"]["fuente_id"], "fundae")
        self.assertIn((f"{DIA}T10:30:20Z", "correcta"), self.fines(self.raiz, ALTA_ID))
        self.assertIn(ALTA_ID, self.panel(self.raiz, f"{DIA}T11:30:00Z"))
        self.comprobar_como_a_tiempo((*fallos.DIGITALIZATE, ALTA_ID), f"{DIA}T11:30:00Z")

    def test_dos_pendientes_el_segundo_recalculado_tras_el_alta_del_primero(self) -> None:
        """El segundo se recalcula con el alta del primero y se aplica con su corte propio, que llega a su ficha.

        El primero trae el alta en una ficha anterior a la del proveedor conocido; el segundo, en una posterior. Tras
        el recálculo, la unidad del alta es conocida y su observación es la de esa ficha: no pasa del corte propio.
        """
        primero = self.quedar_pendiente("10:30", {CONOCIDO: 10, NUEVO: 5}, f"{DIA}T10:35:00Z")
        segundo = self.quedar_pendiente("11:00", {CONOCIDO: 10, NUEVO: 20}, f"{DIA}T11:05:00Z")
        self.assertEqual((primero["censo"]["altas"], segundo["censo"]["altas"]), ([ALTA], [ALTA]))
        for raiz in (self.raiz, self.a_tiempo):
            self.ciclo(raiz, "11:30", {CONOCIDO: 10, NUEVO: 20})
        pendientes = operacion_fuente.leer_pendientes("fundae", self.raiz)
        # El primero da el alta; el segundo se recalcula sobre ella y se aplica con su corte propio.
        self.componer_las_dos(f"{DIA}T12:00:00Z")
        self.assertEqual(pendientes, [(f"{DIA}T10:30:10Z", primero), (f"{DIA}T11:00:20Z", segundo)])
        fines = self.fines(self.raiz, ALTA_ID)
        for fin in (f"{DIA}T10:30:05Z", f"{DIA}T11:00:20Z", f"{DIA}T11:30:20Z"):
            self.assertIn((fin, "correcta"), fines)
        # Recalculado sobre el almacén con el alta, su corte (que cuenta cada observación) es el del original: ninguna
        # observación del recalculado pasa del corte propio con el que se aplica.
        original, _, _ = operacion_fuente.rutas_de_la_fuente("fundae", self.raiz)
        entrada = almacen.solicitud(self.raiz / almacen.RUTA)
        identidades = conocidos.leer(
            almacen.EntradaCatalogo(
                admision=entrada,
                sha256_admision=hashlib.sha256(entrada.validacion_destino.read_bytes()).hexdigest(),
            )
        )
        recalculado = fundae.recalcular(original, segundo, identidades)
        self.assertEqual(recalculado["censo"]["altas"], [])
        del_alta = next(f["observacion"] for f in recalculado["observaciones_catalogo"] if f["id"] == ALTA_ID)
        self.assertEqual(del_alta["terminado_el"], pendientes[1][0])
        self.assertEqual(operacion_fuente._corte_del_conjunto(original, recalculado), pendientes[1][0])
        self.comprobar_como_a_tiempo((*fallos.DIGITALIZATE, ALTA_ID), f"{DIA}T12:00:00Z")


if __name__ == "__main__":
    unittest.main()
