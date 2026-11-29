"""Equivalencia, interrupciones y volumen de dos generaciones sucesivas con transporte local."""

import copy
import hashlib
import itertools
import json
import tempfile
import unittest
from collections.abc import Callable
from pathlib import Path
from unittest.mock import patch

from plataforma_datos.orquestacion import almacen_generaciones as remoto
from plataforma_datos.orquestacion import bloques_almacen as v1
from plataforma_datos.orquestacion import bloques_incrementales as incremental
from plataforma_datos.orquestacion import generacion_operativa as generacion
from plataforma_datos.orquestacion.pruebas.test_almacen_artefactos import REVISION, serializar, sha
from plataforma_datos.orquestacion.pruebas.test_almacen_trabajos import Memoria
from plataforma_datos.orquestacion.pruebas.test_generacion_operativa import preparar
from plataforma_datos.orquestacion.sustitucion import huellas_del_arbol


class Medidor(Memoria):
    """Cuenta cuerpos PUT, GET y lectura independiente posterior a cada PUT en un único almacén aislado."""

    def __init__(self) -> None:
        super().__init__()
        self.reiniciar_medida()

    def reiniciar_medida(self) -> None:
        """Empieza una medición conservando los objetos y los controles de las generaciones previas."""
        self.bytes_subidos = self.bytes_leidos = self.peticiones = 0

    def guardar(self, clave: str, origen: Path, sha256: str, bytes_esperados: int) -> None:
        """Comprueba los bytes realmente disponibles después de cada escritura y los contabiliza."""
        super().guardar(clave, origen, sha256, bytes_esperados)
        assert hashlib.sha256(self.objetos[clave]).hexdigest() == sha256
        self.bytes_subidos += bytes_esperados
        self.bytes_leidos += len(self.objetos[clave])
        self.peticiones += 2

    def recuperar(self, clave: str, destino_nuevo: Path, sha256: str, bytes_maximos: int) -> None:
        """Cuenta los objetos cuya recepción terminó con el tamaño y la huella esperados."""
        self.peticiones += 1
        super().recuperar(clave, destino_nuevo, sha256, bytes_maximos)
        self.bytes_leidos += destino_nuevo.stat().st_size

    def guardar_control(self, clave: str, contenido: bytes, etag_esperado: str | None) -> bool:
        """Cuenta las escrituras condicionales para que los índices se incluyan en el coste.

        Returns:
            Resultado de la comparación e intercambio.
        """
        self.bytes_subidos += len(contenido)
        self.peticiones += 1
        return super().guardar_control(clave, contenido, etag_esperado)

    def leer_control(self, clave: str, bytes_maximos: int) -> tuple[bytes, str] | None:
        """Incluye las consultas de índice y las comprobaciones de ausencia en la medida.

        Returns:
            Control encontrado o ausencia confirmada.
        """
        self.peticiones += 1
        valor = super().leer_control(clave, bytes_maximos)
        if valor:
            self.bytes_leidos += len(valor[0])
        return valor


class DosGeneraciones(unittest.TestCase):
    """Una base v1 ya guardada y una segunda generación con altas, bajas y cambios, del exportador real."""

    def setUp(self) -> None:
        """Prepara una base v1 verificable y una segunda generación con altas, bajas y cambios."""
        temporal = tempfile.TemporaryDirectory()
        self.addCleanup(temporal.cleanup)
        self.raiz = Path(temporal.name).resolve()
        self.origen = self.raiz / "origen"
        preparar(self.origen)
        self.paquete = self.origen / "datos/manifiesto.json"
        self.registros = json.loads(self.paquete.read_bytes())
        for i in range(390):
            self.cambiar(i, "archivo " + str(i) + " contenido" * 120)
        self.primera, self.h1 = self.exportar("primera")
        self.cambiar(38, "nueva revisión")
        self.cambiar(420, "añadido")
        self.cambiar(3, None)
        self.segunda, self.h2 = self.exportar("segunda")
        self.almacen = self.almacen_nuevo()
        remoto.guardar_generacion(self.primera, REVISION, self.h1, self.almacen)
        self.anterior = (self.primera, REVISION, self.h1)
        self.marcador = f"generaciones/{self.h2}.json"
        self.puntero = incremental._clave(self.marcador)

    def almacen_nuevo(self) -> Medidor:
        """El almacén vacío de la prueba: en memoria, salvo que la clase lo quiera en disco.

        Returns:
            Un almacén con controles condicionales.
        """
        return Medidor()

    def cambiar(self, i: int, valor: str | None) -> None:
        """Actualiza el paquete y el manifiesto de datos del siguiente ensayo."""
        nombre = f"apartado-{i}.json"
        ruta = self.paquete.parent / nombre
        if valor is None:
            del self.registros[nombre]
            ruta.unlink()
        else:
            contenido = serializar({"dato": valor})
            ruta.write_bytes(contenido)
            self.registros[nombre] = {"sha256": sha(contenido)}

    def exportar(self, nombre: str) -> tuple[Path, str]:
        """Genera un inventario por el exportador real.

        Returns:
            Carpeta de la generación y SHA del manifiesto autorizado.
        """
        self.paquete.write_bytes(serializar(self.registros))
        destino = self.raiz / nombre
        informe = generacion.exportar_generacion(self.origen, destino, REVISION)
        return destino, informe["sha256Manifiesto"]

    def guardar(self, almacen: Medidor | None = None) -> dict:
        """Almacena la segunda generación por tramos de la primera.

        Returns:
            Resumen del verificador.
        """
        destino = self.almacen if almacen is None else almacen
        return remoto.guardar_generacion(self.segunda, REVISION, self.h2, destino, anterior=self.anterior)

    def bloque_reusado(self) -> str:
        """Localiza un objeto de la primera generación con miembros que figuran también en la segunda.

        Returns:
            Clave remota del bloque.
        """
        previo = self.almacen.objetos[f"agrupaciones/v1/generaciones/{self.h1}.sha256"].decode()
        objeto = self.almacen.objetos["blobs/" + previo][:32].hex()
        return "blobs/" + objeto

    def exigir_restauracion_identica(
        self, nombre: str, origen: Path, huella: str, almacen: Medidor | None = None
    ) -> None:
        """Restaura por la ruta pública y compara todo el árbol, byte a byte, con la generación exportada."""
        destino = self.raiz / nombre
        remoto.recuperar_generacion(destino, REVISION, huella, self.almacen if almacen is None else almacen)
        self.assertEqual(huellas_del_arbol(destino), huellas_del_arbol(origen))

    def exigir_sin_restos(self, nombre: str) -> None:
        """Un rechazo no deja el destino ni la carpeta temporal de la recuperación."""
        self.assertFalse((self.raiz / nombre).exists())
        self.assertEqual([p.name for p in self.raiz.iterdir() if p.name.startswith(".recuperando-")], [])


class PruebaBloquesIncrementales(DosGeneraciones):
    """Usa la ruta pública del almacenador y dos manifiestos auténticos con cambios de contenido."""

    def test_reutiliza_y_restaura_tras_retirar_manifiesto_e_indice_anteriores(self) -> None:
        """La segunda generación sube solo los cambios y se recupera sin el manifiesto ni el índice de la primera."""
        prueba = Medidor()
        remoto.guardar_generacion(self.primera, REVISION, self.h1, prueba)
        prueba.reiniciar_medida()
        esperado = remoto.guardar_generacion(self.segunda, REVISION, self.h2, prueba)
        self.almacen.reiniciar_medida()
        self.assertEqual(self.guardar(), esperado)
        self.assertLess(self.almacen.bytes_subidos, prueba.bytes_subidos // 3)
        self.assertLess(
            self.almacen.bytes_subidos + self.almacen.bytes_leidos, prueba.bytes_subidos + prueba.bytes_leidos
        )
        self.assertEqual(self.guardar(), esperado)
        del self.almacen.objetos[f"generaciones/{self.h1}.json"]
        del self.almacen.objetos[f"agrupaciones/v1/generaciones/{self.h1}.sha256"]
        self.exigir_restauracion_identica("recuperada", self.segunda, self.h2)

    def test_origen_de_generacion_v2_tambien_se_reutiliza(self) -> None:
        """La tercera generación parte de una v2 que parte de una v1 y se restaura con un solo índice."""
        self.guardar()
        self.cambiar(100, "tercera")
        destino, huella = self.exportar("tercera")
        antes = set(self.almacen.objetos)
        remoto.guardar_generacion(destino, REVISION, huella, self.almacen, anterior=(self.segunda, REVISION, self.h2))
        nuevos = set(self.almacen.objetos) - antes
        self.assertIn(f"agrupaciones/v2/generaciones/{huella}.sha256", nuevos)
        self.assertNotIn(f"agrupaciones/v1/generaciones/{huella}.sha256", nuevos)
        # Ni la base v1 ni la v2 intermedia hacen falta como generaciones: solo sus bloques.
        for clave in (f"generaciones/{self.h1}.json", f"generaciones/{self.h2}.json", self.puntero):
            del self.almacen.objetos[clave]
        self.exigir_restauracion_identica("restaurada", destino, huella)

    def test_manifiesto_anterior_distinto_de_la_reserva_rechaza_la_escritura(self) -> None:
        """La integridad de los bytes de partida se enlaza al SHA autorizado por el supervisor."""
        with self.assertRaises(remoto.AlmacenGeneracionesInvalido):
            remoto.guardar_generacion(
                self.segunda, REVISION, self.h2, self.almacen, anterior=(self.primera, REVISION, "f" * 64)
            )
        self.assertNotIn(self.marcador, self.almacen.objetos)

    def test_bloque_reusado_corrupto_o_ausente_impide_confirmar_nueva_generacion(self) -> None:
        """Comprueba los objetos heredados aunque el marcador anterior sea válido."""
        clave = self.bloque_reusado()
        for alterado in ("objeto dañado".encode(), None):
            with self.subTest(bytes_remotos=alterado):
                if alterado is None:
                    del self.almacen.objetos[clave]
                else:
                    self.almacen.objetos[clave] = alterado
                with self.assertRaises(remoto.AlmacenGeneracionesInvalido):
                    self.guardar()
                self.assertNotIn(self.marcador, self.almacen.objetos)
                self.assertNotIn(self.puntero, self.almacen.objetos)

    def test_bloque_referido_corrupto_o_ausente_impide_restaurar_y_no_deja_destino(self) -> None:
        """Una generación v2 cuyo bloque heredado falta o cambia no se restaura a medias."""
        self.guardar()
        clave = self.bloque_reusado()
        for alterado in ("objeto dañado".encode(), None):
            with self.subTest(bytes_remotos=alterado):
                if alterado is None:
                    del self.almacen.objetos[clave]
                else:
                    self.almacen.objetos[clave] = alterado
                with self.assertRaises(remoto.AlmacenGeneracionesInvalido):
                    remoto.recuperar_generacion(self.raiz / "fallida", REVISION, self.h2, self.almacen)
                self.exigir_sin_restos("fallida")

    def indices_alterados(self) -> list[tuple[str, bytes]]:
        """Índices con huella propia válida que no describen la generación.

        Returns:
            Nombre del caso y bytes del índice.
        """
        indice = self.almacen.objetos["blobs/" + self.almacen.objetos[self.puntero].decode()]
        ancho = incremental.FILA.size
        huella, tamano, inicio = incremental.FILA.unpack(indice[:ancho])
        archivos = json.loads((self.segunda / "manifiesto.json").read_bytes())["archivos"]
        contenidos = incremental.inventario(self.marcador, archivos).contenidos
        # Dos miembros del mismo tamaño y del mismo objeto con sus tramos cruzados: caben, pero no son sus bytes.
        filas = [indice[i : i + ancho] for i in range(0, len(indice), ancho)]
        a, b = next(
            (i, j)
            for i, j in itertools.combinations(range(len(filas)), 2)
            if contenidos[i].tamano == contenidos[j].tamano and filas[i][:32] == filas[j][:32]
        )
        cruzadas = [*filas]
        cruzadas[a], cruzadas[b] = filas[b], filas[a]
        # Un objeto íntegro que contiene el primer miembro, pero cuatro veces mayor que lo que se usa de él.
        primero = contenidos[0]
        cuerpo = (self.segunda / "contenido" / primero.rutas[0]).read_bytes()
        inflado = cuerpo + bytes(3 * len(cuerpo) + 1)
        self.almacen.objetos["blobs/" + sha(inflado)] = inflado
        fila_inflada = incremental.FILA.pack(bytes.fromhex(sha(inflado)), len(inflado), 0)
        return [
            ("truncado", indice[:-1]),
            ("sin la última fila", indice[:-ancho]),
            ("con una fila de más", indice + indice[:ancho]),
            ("inicio fuera del bloque", incremental.FILA.pack(huella, tamano, 2**63) + indice[ancho:]),
            ("bloque inexistente", incremental.FILA.pack(bytes(32), tamano, inicio) + indice[ancho:]),
            ("tramos cruzados entre dos miembros", b"".join(cruzadas)),
            ("bloque mucho mayor que lo usado", fila_inflada + indice[ancho:]),
        ]

    def test_indice_impone_tamano_cotas_y_huella_de_cada_miembro(self) -> None:
        """Un índice con su propio SHA válido no puede reemplazar una huella de la generación."""
        self.guardar()
        archivos = json.loads((self.segunda / "manifiesto.json").read_bytes())["archivos"]
        for nombre, alterado in self.indices_alterados():
            with self.subTest(indice=nombre):
                self.almacen.objetos[self.puntero] = sha(alterado).encode()
                self.almacen.objetos["blobs/" + sha(alterado)] = alterado
                with self.assertRaises(remoto.AlmacenGeneracionesInvalido):
                    remoto.recuperar_generacion(self.raiz / "fallida", REVISION, self.h2, self.almacen)
                self.exigir_sin_restos("fallida")
                # El transporte lo rechaza por sí mismo, antes de la admisión final de la generación.
                with tempfile.TemporaryDirectory(dir=self.raiz) as carpeta, self.assertRaises(ValueError):
                    incremental.recuperar_si_existe(
                        Path(carpeta) / "contenido", incremental.inventario(self.marcador, archivos), self.almacen
                    )

    def test_fallo_al_confirmar_control_admite_reintento_desde_el_indice_exactamente_guardado(self) -> None:
        """Una respuesta de escritura perdida conserva un punto de reanudación verificado."""
        self.almacen.corte = (self.puntero, "despues")
        with self.assertRaises(remoto.AlmacenGeneracionesInvalido):
            self.guardar()
        self.assertNotIn(self.marcador, self.almacen.objetos)
        self.almacen.corte = None
        self.guardar()
        self.assertIn(self.marcador, self.almacen.objetos)

    def test_un_indice_ya_confirmado_se_coteja_entero_antes_de_guardar_el_marcador(self) -> None:
        """Repetir la conservación sobre un índice existente vuelve a leer sus objetos; uno dañado la detiene."""
        self.guardar()
        del self.almacen.objetos[self.marcador]
        indice = self.almacen.objetos["blobs/" + self.almacen.objetos[self.puntero].decode()]
        objeto = "blobs/" + indice[:32].hex()
        integro = self.almacen.objetos[objeto]
        self.almacen.objetos[objeto] = b"objeto cambiado"
        with self.assertRaises(remoto.AlmacenGeneracionesInvalido):
            self.guardar()
        self.assertNotIn(self.marcador, self.almacen.objetos)
        self.almacen.objetos[objeto] = integro
        self.guardar()
        self.exigir_restauracion_identica("tras-reparar", self.segunda, self.h2)

    def con_un_corte(self, numero: int) -> Medidor:
        """Copia del almacén de partida cuya escritura número `numero` (objeto o control) falla una sola vez.

        Returns:
            El almacén con el corte armado.
        """
        almacen = copy.deepcopy(self.almacen)
        cuenta = itertools.count()

        def con_corte(original: Callable[..., object]) -> Callable[..., object]:
            def escritura(*argumentos: object) -> object:
                if next(cuenta) == numero:
                    raise OSError("conexión cortada")
                return original(*argumentos)

            return escritura

        almacen.guardar, almacen.guardar_control = con_corte(almacen.guardar), con_corte(almacen.guardar_control)
        return almacen

    def test_cortar_cualquier_escritura_no_confirma_la_generacion_y_el_reintento_la_completa(self) -> None:
        """Ninguna interrupción deja una generación restaurable a medias; repetir con los mismos datos la termina."""
        ensayo = copy.deepcopy(self.almacen)
        ensayo.eventos.clear()
        esperado = self.guardar(ensayo)
        escrituras = sum(operacion in ("guardar", "control") for operacion, _ in ensayo.eventos)
        self.assertGreater(escrituras, 3)
        for corte in range(escrituras):
            with self.subTest(escritura=corte):
                almacen = self.con_un_corte(corte)
                with self.assertRaises(remoto.AlmacenGeneracionesInvalido):
                    self.guardar(almacen)
                self.assertNotIn(self.marcador, almacen.objetos)
                with self.assertRaises(remoto.AlmacenGeneracionesInvalido):
                    remoto.recuperar_generacion(self.raiz / "parcial", REVISION, self.h2, almacen)
                self.exigir_sin_restos("parcial")
                self.assertEqual(self.guardar(almacen), esperado)
                self.exigir_restauracion_identica(f"completa-{corte}", self.segunda, self.h2, almacen)

    def test_no_trata_una_indisponibilidad_del_indice_como_ausencia(self) -> None:
        """Una lectura interrumpida aborta la escritura antes del marcador, y la restauración, sin probar el legado."""
        with (
            patch.object(self.almacen, "leer_control", side_effect=TimeoutError),
            self.assertRaises(remoto.AlmacenGeneracionesInvalido),
        ):
            self.guardar()
        self.assertNotIn(self.marcador, self.almacen.objetos)
        self.guardar()
        original = self.almacen.leer_control

        def sin_respuesta(clave: str, maximo: int) -> tuple[bytes, str] | None:
            if clave == self.puntero:
                raise TimeoutError
            return original(clave, maximo)

        self.almacen.eventos.clear()
        with (
            patch.object(self.almacen, "leer_control", side_effect=sin_respuesta),
            self.assertRaises(remoto.AlmacenGeneracionesNoDisponible),
        ):
            remoto.recuperar_generacion(self.raiz / "sin-indice", REVISION, self.h2, self.almacen)
        self.exigir_sin_restos("sin-indice")
        self.assertEqual([clave for _, clave in self.almacen.eventos if clave.startswith("blobs/")], [])

    def test_los_bloques_nuevos_no_superan_la_cota_del_formato(self) -> None:
        """Los cuerpos nuevos se agrupan hasta la cota de bloque y los grandes viajan solos."""
        cota = v1.BYTES_BLOQUE
        tamanos = [cota // 2, cota // 2, 1, cota, cota - 1, 2]
        nuevos = [v1.Contenido(f"{i:064x}", tamano, [f"r{i}"]) for i, tamano in enumerate(tamanos)]
        lotes = [[c.tamano for c in lote] for lote in incremental._lotes(nuevos)]
        self.assertEqual(lotes, [[cota // 2, cota // 2], [1, cota - 1], [2]])


if __name__ == "__main__":
    unittest.main()
