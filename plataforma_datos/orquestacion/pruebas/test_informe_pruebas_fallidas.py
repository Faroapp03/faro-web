"""El informe de un paso fallido nombra las pruebas que fallaron aunque estén lejos del final de su salida.

Caso real del 28/11/2026: la batería de los datos nuevos terminó con 5 fallidas de 2.996 y el informe solo guardó la
cola, con el recuento y sin sus nombres; el ciclo se rechazó sin que constara por qué.
"""

import json
import unittest
from pathlib import Path

from plataforma_datos.orquestacion import informe_de_la_actualizacion as informe
from plataforma_datos.orquestacion import pruebas_que_fallan
from plataforma_datos.orquestacion.actualizar import Paso

NOMBRE_DEL_PASO = "Comprobaciones de los datos nuevos"
PREFIJO = pruebas_que_fallan.PREFIJO
SEPARADOR = pruebas_que_fallan.SEPARADOR
CASA = str(Path.home())


def _evento(tipo: str, datos: dict) -> str:
    """Una línea como las del informe de pruebas de Node (`scripts/registro-pruebas.ts`).

    Returns:
        El evento en JSON compacto.
    """
    return json.dumps({"type": tipo, "data": datos}, ensure_ascii=False, separators=(",", ":"))


def _fallo_node(  # noqa: PLR0913 - cada forma de fallo de Node, explícita y con nombre.
    archivo: str,
    nombre: str,
    mensaje: str,
    *,
    tipo: str | None = "testCodeFailure",
    grupo: bool = False,
    envoltorio: str = "",
) -> str:
    """El fallo de una prueba o de un grupo de Node, con la causa envuelta en ERR_TEST_FAILURE como la escribe Node.

    Returns:
        La línea del evento `test:fail`.
    """
    error = {
        "nombre": "Error",
        "mensaje": envoltorio or f"{nombre}\n\n{mensaje}",
        "pila": "Error [ERR_TEST_FAILURE]: ...",
        "causa": {"nombre": "AssertionError", "mensaje": mensaje, "pila": "AssertionError [ERR_ASSERTION]: ..."},
        **({"tipoDeFallo": tipo} if tipo is not None else {}),
    }
    detalles = {"duration_ms": 12.5, "error": error, **({"type": "suite"} if grupo else {})}
    return _evento("test:fail", {"name": nombre, "nesting": 0, "details": detalles, "file": f"/runner/faro/{archivo}"})


def _resumen_node(archivo: str, pruebas: int) -> str:
    """El resumen en verde de un archivo de pruebas de Node.

    Returns:
        La línea del evento `test:summary`.
    """
    cuentas = {"tests": pruebas, "failed": 0, "passed": pruebas, "skipped": 0}
    return _evento("test:summary", {"success": True, "counts": cuentas, "file": f"…/{archivo}"})


FALLOS = [
    ("pruebas/formacion/catalogo-cursos-publico.test.ts", "las ediciones publicadas siguen abiertas", "3 !== 0"),
    ("pruebas/formacion/catalogo-cursos-publico.test.ts", "cada edición conserva su plazo", "false == true"),
    ("pruebas/web-catalogo-cursos/vista.test.ts", "la ficha enseña su fecha", "'29 de noviembre' !== '28'"),
    ("pruebas/web-publicacion/humo-de-datos.test.ts", "el humo abre Cursos", "test timed out after 30000ms"),
    ("pruebas/comun/formato.test.ts", "el día de hoy se escribe en castellano", "Expected values to be equal"),
]


def _linea(archivo: str, nombre: str, mensaje: str) -> str:
    """La línea que el informe debe escribir para un fallo de Node.

    Returns:
        «Prueba fallida: archivo › nombre — mensaje».
    """
    return f"{PREFIJO} {archivo.rsplit('/', 1)[-1]} › {nombre}{SEPARADOR}{mensaje}"


def _bateria_del_28() -> str:
    """Miles de resúmenes en verde con los cinco fallos repartidos lejos del final y el recuento global al cierre.

    Returns:
        La salida de la batería.
    """
    lineas = [_resumen_node(f"pruebas/lote-{i}.test.ts", 12) for i in range(3000)]
    for posicion, (archivo, nombre, mensaje) in zip((150, 900, 1700, 2400, 2900), FALLOS, strict=True):
        lineas.insert(posicion, _fallo_node(archivo, nombre, mensaje))
    global_ = {"success": False, "counts": {"tests": 2996, "failed": 5, "skipped": 5}}
    lineas.append(_evento("test:summary", global_))
    return "\n".join(lineas) + "\nCódigo de salida de la verificación: 1\n"


def _diagnostico(salida: str) -> str:
    """El diagnóstico que el informe guarda para el paso fallido con esta salida.

    Returns:
        El texto del diagnóstico.
    """
    texto = informe.diagnosticos([Paso(NOMBRE_DEL_PASO, 1, 271.2, salida)])[0]
    assert texto is not None
    return texto


class PruebasDeNode(unittest.TestCase):
    """Los fallos del ejecutor de Node constan con su archivo, su nombre y su error."""

    def test_nombra_las_cinco_pruebas_que_fallan_entre_miles_de_resultados(self) -> None:
        """El caso del 28/11: cinco fallos repartidos entre tres mil resúmenes."""
        texto = _diagnostico(_bateria_del_28())
        for archivo, nombre, mensaje in FALLOS:
            self.assertIn(_linea(archivo, nombre, mensaje), texto)
        # La cola sigue: el recuento global y el código de salida.
        self.assertIn('"failed":5', texto)
        self.assertTrue(texto.rstrip().endswith("Código de salida de la verificación: 1"))
        self.assertLessEqual(len(texto.encode()), informe.MAX_DIAGNOSTICO_POR_PASO)

    def test_el_grupo_que_solo_cuenta_pruebas_fallidas_no_se_repite(self) -> None:
        """El grupo que falla porque falla una de sus pruebas no añade nada a la línea de esa prueba."""
        salida = "\n".join(
            [
                _fallo_node("pruebas/x.test.ts", "la prueba", "1 !== 2"),
                _fallo_node(
                    "pruebas/x.test.ts",
                    "el grupo",
                    "",
                    tipo="subtestsFailed",
                    grupo=True,
                    envoltorio="1 subtest failed",
                ),
            ]
        )
        self.assertEqual(pruebas_que_fallan.nombradas(salida), [_linea("x.test.ts", "la prueba", "1 !== 2")])

    def test_un_gancho_que_falla_consta_con_su_causa_y_sin_las_pruebas_canceladas(self) -> None:
        """Si falla el before de un grupo, la causa solo viaja en el grupo; sus pruebas, canceladas, no dicen nada."""
        cancelada = "test did not finish before its parent and was cancelled"
        salida = "\n".join(
            [
                _fallo_node("pruebas/g.test.ts", "primera", cancelada, tipo="cancelledByParent", envoltorio=cancelada),
                _fallo_node("pruebas/g.test.ts", "segunda", cancelada, tipo="cancelledByParent", envoltorio=cancelada),
                _fallo_node(
                    "pruebas/g.test.ts",
                    "abre el paquete",
                    "no se pudo abrir datos/catalogo.json",
                    tipo="hookFailed",
                    grupo=True,
                    envoltorio="failed running before hook",
                ),
            ]
        )
        self.assertEqual(
            pruebas_que_fallan.nombradas(salida),
            [_linea("g.test.ts", "abre el paquete", "no se pudo abrir datos/catalogo.json")],
        )

    def test_una_salida_sin_tipo_de_fallo_descarta_solo_el_grupo(self) -> None:
        """Una salida anterior a `tipoDeFallo` se lee como antes: la prueba consta y el grupo no."""
        salida = "\n".join(
            [
                _fallo_node("pruebas/v.test.ts", "la prueba", "1 !== 2", tipo=None),
                _fallo_node("pruebas/v.test.ts", "el grupo", "", tipo=None, grupo=True, envoltorio="1 subtest failed"),
            ]
        )
        self.assertEqual(pruebas_que_fallan.nombradas(salida), [_linea("v.test.ts", "la prueba", "1 !== 2")])

    def test_una_linea_que_no_es_json_no_rompe_la_lectura(self) -> None:
        """Un texto que contiene la marca sin ser un evento se ignora."""
        salida = 'aviso con "type":"test:fail" dentro\n' + _fallo_node("pruebas/y.test.ts", "otra", "falla")
        self.assertEqual(len(pruebas_que_fallan.nombradas(salida)), 1)

    def test_un_nombre_con_palabra_de_credencial_conserva_su_error(self) -> None:
        """«valida el token» no es una credencial: el saneado no se traga el error que le sigue."""
        texto = _diagnostico(_fallo_node("pruebas/t.test.ts", "valida el token", "AssertionError esperado"))
        self.assertIn(_linea("t.test.ts", "valida el token", "AssertionError esperado"), texto)


class PruebasDePython(unittest.TestCase):
    """Los FAIL y ERROR de unittest constan con su prueba y la excepción final de su traza."""

    SALIDA = "\n".join(
        [
            "." * 70,
            "=" * 70,
            "FAIL: test_plazo_abierto (plataforma_datos.cursos.pruebas.test_plazos.Plazos.test_plazo_abierto)",
            "El plazo de una edición publicada sigue abierto.",
            "-" * 70,
            "Traceback (most recent call last):",
            '  File "test_plazos.py", line 40, in test_plazo_abierto',
            "    self.assertEqual(cerrados, [])",
            "AssertionError: Lists differ: ['1600543'] != []",
            "",
            "First list contains 1 additional elements.",
            "=" * 70,
            "ERROR: test_lectura (plataforma_datos.cursos.pruebas.test_lectura.Lectura.test_lectura)",
            "-" * 70,
            "Traceback (most recent call last):",
            '  File "lector.py", line 12, in leer',
            "    return int(valor)",
            "ValueError: invalid literal for int() with base 10: 'x'",
            "",
            "The above exception was the direct cause of the following exception:",
            "",
            "Traceback (most recent call last):",
            '  File "lector.py", line 14, in leer',
            "    raise FormatoInesperado('fecha fuera del corte') from error",
            "plataforma_datos.comun.nucleo.FormatoInesperado: fecha fuera del corte",
            "",
            "-" * 70,
            "Ran 892 tests in 301.4s",
            "",
            "FAILED (failures=1, errors=1)",
            *[f"línea de cola {i}" for i in range(200)],
        ]
    )

    def test_nombra_cada_fail_y_error_con_la_excepcion_de_su_traza(self) -> None:
        """Una excepción de varias líneas se lee entera; de dos encadenadas, la final."""
        texto = _diagnostico(self.SALIDA)
        plazos = "plataforma_datos.cursos.pruebas.test_plazos.Plazos.test_plazo_abierto"
        self.assertIn(
            f"{plazos}{SEPARADOR}AssertionError: Lists differ: ['1600543'] != [] | First list contains 1 additional"
            " elements.",
            texto,
        )
        lectura = "plataforma_datos.cursos.pruebas.test_lectura.Lectura.test_lectura"
        self.assertIn(f"{lectura}{SEPARADOR}plataforma_datos.comun.nucleo.FormatoInesperado: fecha fuera", texto)
        self.assertNotIn("invalid literal", texto.split(lectura, 1)[1].splitlines()[0])

    def test_una_cabecera_sin_separador_de_cierre_no_se_pierde(self) -> None:
        """La salida termina dentro de la traza (un corte): la prueba consta con lo último que dijo."""
        salida = "\n".join(
            [
                "=" * 70,
                "FAIL: test_corte (paquete.pruebas.test_corte.Corte.test_corte)",
                "-" * 70,
                "Traceback (most recent call last):",
                '  File "corte.py", line 3, in test_corte',
                "AssertionError: se cortó",
            ]
        )
        self.assertEqual(
            pruebas_que_fallan.nombradas(salida),
            [f"{PREFIJO} paquete.pruebas.test_corte.Corte.test_corte{SEPARADOR}AssertionError: se cortó"],
        )


class LimitesYSaneado(unittest.TestCase):
    """Las pruebas fallidas salen saneadas, caben en su tope y no cambian el resto del diagnóstico."""

    def test_un_error_con_ruta_personal_o_credencial_se_sanea(self) -> None:
        """El error de una prueba pasa por el mismo saneado que la cola."""
        # La carpeta personal se compone al ejecutarse: ninguna ruta de máquina queda escrita en el código.
        mensaje = f"no existe {CASA}/Mis documentos/Año 2026/datos.json token=sintetico-123"
        texto = _diagnostico(_fallo_node("pruebas/z.test.ts", "lee los datos", mensaje))
        self.assertIn("z.test.ts › lee los datos", texto)
        for privado in (CASA, "Mis documentos", "sintetico-123"):
            self.assertNotIn(privado, texto)

    def test_se_sanea_antes_de_recortar_lo_que_cae_en_el_limite(self) -> None:
        """Un correo que el recorte partiría se reconoce entero antes y no deja ningún trozo."""
        prefijo = len(_linea("c.test.ts", "avisa", ""))
        mensaje = "x" * (pruebas_que_fallan.MAX_LINEA - prefijo - 8) + " persona.sintetica@example.org y más texto"
        linea = informe._pruebas_fallidas(_fallo_node("pruebas/c.test.ts", "avisa", mensaje)).splitlines()[0]
        self.assertLessEqual(len(linea), pruebas_que_fallan.MAX_LINEA)
        for trozo in ("persona", "sintetica", "example"):
            self.assertNotIn(trozo, linea)

    def test_muchos_fallos_caben_en_su_tope_y_dicen_cuantos_faltan(self) -> None:
        """Quinientos fallos: los que caben, y el aviso con los que faltan."""
        salida = "\n".join(_fallo_node(f"pruebas/f{i}.test.ts", f"prueba {i}", "x" * 120) for i in range(500))
        fallidas = informe._pruebas_fallidas(salida)
        self.assertLessEqual(len(fallidas.encode()), informe.MAX_PRUEBAS_FALLIDAS_BYTES)
        listadas = fallidas.count(PREFIJO)
        self.assertGreater(listadas, 0)
        self.assertIn(informe.AVISO_DE_MAS_FALLOS.format(500 - listadas), fallidas)
        self.assertLessEqual(len(_diagnostico(salida).encode()), informe.MAX_DIAGNOSTICO_POR_PASO)

    def test_sin_pruebas_fallidas_el_diagnostico_no_cambia(self) -> None:
        """Una salida que no nombra pruebas fallidas da el mismo diagnóstico que antes de este cambio."""
        salida = "\n".join(f"paso {i}: sin novedad" for i in range(5000)) + "\nError: la orden terminó con código 2"
        cola = informe.sanear(informe._cola(salida))
        self.assertEqual(_diagnostico(salida), informe._ultimas_lineas(cola, maximo=informe.MAX_DIAGNOSTICO_POR_PASO))


if __name__ == "__main__":
    unittest.main()
