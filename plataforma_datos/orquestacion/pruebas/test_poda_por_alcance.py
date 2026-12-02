"""Ensaya el plan entre capturas y prueba la exclusión de escritores con transacciones SQLite reales."""

from __future__ import annotations

import copy
import fcntl
import hashlib
import json
import sqlite3
import tempfile
import threading
import unittest
from collections.abc import Iterator
from contextlib import closing, contextmanager
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from plataforma_datos.orquestacion import operar_poda as operador
from plataforma_datos.orquestacion import poda_por_alcance as poda


def _sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def _lectura(indice: int, carga: dict) -> dict:
    dia = f"2026-01-{indice:02d}"
    return copy.deepcopy(carga) | {
        "desde": dia + "T10:00:00Z",
        "hasta": dia + "T10:00:01Z",
        "lectura": str(uuid4()),
        "sha256LecturasOriginales": _sha(dia.encode()),
    }


class _Espejo:
    def __init__(self, base: Path, datos: dict, estado: dict) -> None:
        self.base = base
        self.fallar = False
        with sqlite3.connect(base) as db:
            db.execute("CREATE TABLE objetos(sha TEXT PRIMARY KEY, contenido BLOB NOT NULL)")
            db.execute("CREATE TABLE acuses(sha TEXT PRIMARY KEY, cuerpo TEXT NOT NULL)")
            db.execute("CREATE TABLE estado(cuerpo TEXT NOT NULL)")
            db.execute("INSERT INTO estado VALUES (?)", (json.dumps(estado),))
            db.executemany("INSERT INTO objetos VALUES (?,?)", datos.items())
        self.inicio = threading.Event()
        self.atraso = None

    @contextmanager
    def _conexion(self) -> Iterator[sqlite3.Connection]:
        with (
            self.base.with_suffix(".lock").open("a+b") as lock,
            closing(sqlite3.connect(self.base, isolation_level=None)) as db,
        ):
            fcntl.flock(lock, fcntl.LOCK_EX)
            yield db

    @contextmanager
    def exclusiva(self) -> Iterator[_Transaccion]:
        with self._conexion() as db:
            self.inicio.set()
            if self.atraso:
                self.atraso()
            yield _Transaccion(db, self.fallar)

    def nuevo_uso(self, sha: str) -> None:
        with self._conexion() as db:
            fila = db.execute("SELECT contenido FROM objetos WHERE sha=?", (sha,)).fetchone()
            if fila is None:
                raise ValueError("El escritor debe reingresar el contenido antes de referenciarlo")
            estado = json.loads(db.execute("SELECT cuerpo FROM estado").fetchone()[0])
            estado["raices"]["entradas/abierta"] = {sha: len(fila[0])}
            estado["producto"]["pinesDeTrabajos"].append("entradas/abierta")
            db.execute("UPDATE estado SET cuerpo=?", (json.dumps(estado),))

    def contenidos(self) -> dict:
        with sqlite3.connect(self.base) as db:
            return dict(db.execute("SELECT sha,contenido FROM objetos"))


class _Transaccion:
    def __init__(self, db: sqlite3.Connection, fallar: bool) -> None:
        self.db = db
        self.fallar = fallar

    def lectura(self) -> dict:
        val = json.loads(self.db.execute("SELECT cuerpo FROM estado").fetchone()[0])
        val["fisicos"] = dict(self.db.execute("SELECT sha,length(contenido) FROM objetos"))
        return val

    def acuse(self, h: str) -> dict | None:
        fila = self.db.execute("SELECT cuerpo FROM acuses WHERE sha=?", (h,)).fetchone()
        return json.loads(fila[0]) if fila else None

    def retirar(self, h: str, n: int) -> None:
        fila = self.db.execute(
            "DELETE FROM objetos WHERE sha=? AND length(contenido)=? RETURNING contenido", (h, n)
        ).fetchone()
        poda.exigir(fila and _sha(fila[0]) == h, "Contenido irreconocible")
        if self.fallar:
            raise OSError("Interrupción entre retirada y acuse")

    def confirmar(self, h: str, resultado: dict) -> None:
        self.db.execute("INSERT OR REPLACE INTO acuses VALUES (?,?)", (h, json.dumps(resultado)))


class PodaPruebas(unittest.TestCase):
    """Pruebas de restauración, independencia de observaciones y exclusión con toda la transacción."""

    def setUp(self) -> None:
        """Prepara dos versiones y un intento con contenido compartido, una traza y dos objetos obsoletos."""
        self.tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.datos = {_sha(bytes([i])): bytes([i]) for i in range(8)}
        a, b, c, d, e, f, g, h = self.datos
        self.h = h
        lote = f"entradas/v1/bases/{a}/2026-01-01.json"
        raiz = {
            f"generaciones/{a}.json": {a: 1, b: 1},
            f"artefactos/{b}.json": {c: 1},
            f"generaciones/{d}.json": {a: 1, d: 1},
            f"artefactos/{f}.json": {c: 1},
            lote: {e: 1},
            "diarios/traza": {f: 1},
            "agrupaciones/antigua": {g: 1},
        }
        producto = {
            "vigente": {"generacion": {"sha256Manifiesto": a}, "artefacto": {"sha256Artefacto": b}},
            "anterior": {"generacion": {"sha256Manifiesto": d}, "artefacto": {"sha256Artefacto": f}},
            "baseOperativa": {"sha256Manifiesto": a},
            "catalogoPorGeneracion": {a: _sha(b"cv"), d: _sha(b"ca")},
            "pinesDeTrabajos": [],
        }
        ref = {"reserva": 1, "sha256": _sha(b"referencia")}
        obs = {
            "version": 1,
            "almacen": _sha(b"destino"),
            "politica": _sha(b"politica"),
            "referenciaInicial": ref,
            "referenciaFinal": ref,
            "fisicos": dict.fromkeys(self.datos, 1),
            "raices": raiz,
            "producto": producto,
            "controles": {lote: {"base": {"sha256Manifiesto": a}, "dia": "2026-01-01"}},
            "coberturaCompleta": True,
            "escritoresCubiertos": True,
        }
        self.a, self.b, self.c = (_lectura(i, obs) for i in (1, 2, 3))
        self.almacen = _Espejo(Path(self.tmp) / "ensayo.sqlite", self.datos, self.c)
        self.autorizacion = poda.sello(poda.planificar(self.a, self.b))

    def ejecutar(self) -> dict:
        """Tramita el manifiesto fijo del ensayo.

        Returns:
            Acuse de la transacción.
        """
        return operador.tramitar(self.a, self.b, self.almacen, self.autorizacion)

    def test_restaurar_y_reintentar_tras_respuesta_perdida(self) -> None:
        """Un reintento devuelve el mismo acuse y todos los consumidores reconstruyen sus bytes."""
        r = self.ejecutar()
        self.assertEqual(r, self.ejecutar())
        self.assertEqual(r["objetos"], 2)
        resto = self.almacen.contenidos()
        for grupo in poda.observar(self.c)["usos"].values():
            for raiz in grupo:
                for h in self.c["raices"][raiz]:
                    self.assertEqual(_sha(resto[h]), h)

    def test_fallo_entre_efecto_y_acuse_reconcilia(self) -> None:
        """Una caída conserva la intención y el reconciliador acredita la retirada que sí ocurrió."""
        self.almacen.fallar = True
        with self.assertRaises(OSError):
            self.ejecutar()
        self.assertEqual(len(self.almacen.contenidos()), len(self.datos) - 1)
        self.almacen.fallar = False
        self.assertEqual(self.ejecutar()["objetos"], 2)

    def test_escritor_nuevo_protege_objeto_antes_de_barrera(self) -> None:
        """Una raíz que aparece entre el informe y la barrera invalida la autorización previa."""
        self.almacen.nuevo_uso(self.h)
        with self.assertRaisesRegex(ValueError, "estado cambió"):
            self.ejecutar()
        self.assertEqual(self.almacen.contenidos(), self.datos)

    def test_escritor_simultaneo_ve_retirada_antes_de_publicar(self) -> None:
        """La transacción excluye al escritor entre comprobación y efecto."""
        lanzado = threading.Event()
        resultado = []

        def escritor() -> None:
            self.almacen.inicio.wait(5)
            lanzado.set()
            try:
                self.almacen.nuevo_uso(self.h)
            except ValueError as error:
                resultado.append(str(error))

        hilo = threading.Thread(target=escritor)
        self.almacen.atraso = lambda: self.assertTrue(lanzado.wait(5))
        hilo.start()
        self.ejecutar()
        hilo.join(5)
        self.assertFalse(hilo.is_alive())
        self.assertEqual(len(resultado), 1)

    def test_rechazar_captura_repetida_incompleta_o_con_salto(self) -> None:
        """Rechaza dos lecturas del mismo corte archivado, un escritor no cubierto y una referencia inestable."""
        for cambio in (
            {"lectura": self.a["lectura"]},
            {"sha256LecturasOriginales": self.a["sha256LecturasOriginales"]},
            {"desde": self.a["hasta"]},
            {"escritoresCubiertos": False},
            {"coberturaCompleta": False},
            {"referenciaFinal": self.b["referenciaFinal"] | {"reserva": 2}},
            {"almacen": _sha(b"otro")},
            {"politica": _sha(b"otra")},
        ):
            with self.subTest(cambio=cambio), self.assertRaises(ValueError):
                poda.planificar(self.a, self.b | cambio)

    def test_particion_incluye_solo_ausentes_de_ambas(self) -> None:
        """Los blobs recuperados, nuevos y ya desaparecidos quedan fuera de la intersección."""
        obs = copy.deepcopy(self.b)
        g, h = tuple(self.datos)[-2:]
        obs["producto"]["pinesDeTrabajos"].append("agrupaciones/antigua")
        del obs["fisicos"][h]
        obs["fisicos"][_sha(b"nuevo")] = 5
        self.assertIn(g, poda.observar(obs)["vivos"])
        self.assertEqual(poda.planificar(self.a, obs)["candidatos"], {})

    def test_falta_una_raiz_o_su_contenido(self) -> None:
        """Una referencia ausente no se convierte en espacio liberable."""
        obs = copy.deepcopy(self.a)
        del obs["raices"][next(k for k in obs["raices"] if k.startswith("artefactos/"))]
        with self.assertRaisesRegex(ValueError, "Raíz sin resolver"):
            poda.observar(obs)
        obs = copy.deepcopy(self.a)
        del obs["fisicos"][next(iter(self.datos))]
        with self.assertRaisesRegex(ValueError, "Falta un objeto"):
            poda.observar(obs)

    def test_omitir_lectura_de_control_rechaza_el_informe(self) -> None:
        """Un lote listado sin su cuerpo leído queda sin clasificar."""
        obs = copy.deepcopy(self.a)
        obs["controles"] = {}
        with self.assertRaisesRegex(ValueError, "Falta la lectura"):
            poda.observar(obs)

    def test_un_indice_jubilado_no_bloquea_el_informe_posterior(self) -> None:
        """Un índice antiguo puede seguir presente después de retirar sus cuerpos."""
        self.ejecutar()
        with self.almacen.exclusiva() as vista:
            posterior = poda.observar(vista.lectura())
        self.assertEqual(posterior["fueraDeRaices"], {})

    def test_dos_informes_parciales_orientan_sin_habilitar_retirada(self) -> None:
        """Dos observaciones pueden orientar la investigación mientras falta cubrir escritores."""
        primera = self.a | {"escritoresCubiertos": False}
        a, b = (Path(self.tmp) / n for n in ("a.json", "b.json"))
        for p, c in ((a, primera), (b, self.b)):
            p.write_text(json.dumps(c), encoding="utf-8")
        with patch("sys.argv", ["operar_poda", str(a), str(b)]), patch("builtins.print") as salida:
            operador.main()
        r = json.loads(salida.call_args.args[0])
        self.assertEqual(
            (r["modo"], len(r["sinRaizEnAmbas"]), r["manifiestoAutorizable"]), ("comparacion-parcial", 2, None)
        )

    def test_titular_anterior_no_puede_retirar_con_la_barrera_caducada(self) -> None:
        """Un titular que conserva un manejador viejo pierde su capacidad al terminar el turno."""
        with self.almacen.exclusiva() as viejo:
            self.assertTrue(viejo.lectura())
        with self.almacen.exclusiva(), self.assertRaises(sqlite3.ProgrammingError):
            viejo.retirar(self.h, 1)
        self.assertEqual(self.almacen.contenidos(), self.datos)

    def test_autorizacion_concreta_y_modo_informe(self) -> None:
        """Un SHA distinto se rechaza y el comando habitual carece de efectos."""
        with self.assertRaisesRegex(ValueError, "autorización"):
            operador.tramitar(self.a, self.b, self.almacen, _sha(b"sin autorizar"))
        ruta = Path(self.tmp) / "observacion.json"
        ruta.write_text(json.dumps(self.a), encoding="utf-8")
        with patch("sys.argv", ["operar_poda", str(ruta)]), patch("builtins.print") as salida:
            operador.main()
        self.assertEqual(json.loads(salida.call_args.args[0])["modo"], "informe")
        self.assertEqual(self.almacen.contenidos(), self.datos)
