"""Cada orden del paquete tiene su tope, y el de las comprobaciones de los datos cubre sus plazos internos."""

import math
import re
import subprocess
import unittest
from pathlib import Path
from unittest import mock

from plataforma_datos.comun.nucleo import RAIZ
from plataforma_datos.orquestacion import actualizar, hora_limite_del_motor, medidas_del_ciclo
from plataforma_datos.orquestacion import ordenes_de_la_actualizacion as ordenes

VERIFICAR = RAIZ / "scripts" / "verificar.ts"
VERIFICAR_DATOS = RAIZ / "scripts" / "verificar-datos.ts"
PLAZOS_DE_LAS_SUITES = RAIZ / "scripts" / "plazos-de-las-suites.ts"


def _milisegundos(archivo: Path, nombre: str, *, exportado: bool = False) -> int:
    prefijo = "export const" if exportado else "const"
    (valor,) = re.findall(rf"^{prefijo} {nombre} = ([0-9_]+);", archivo.read_text(encoding="utf-8"), re.MULTILINE)
    return int(valor.replace("_", ""))


def plazos_internos_de_verificar_datos() -> int:
    """Suma, en segundos, los plazos que `npm run verificar:datos` se da por dentro, leídos de su código.

    Cada comprobación de `pasosDeDatos` tiene el plazo por paso; después vienen las pruebas de unidad, las de Python y
    el humo, cada una con el suyo.

    Returns:
        La suma de todos ellos.
    """
    codigo = VERIFICAR_DATOS.read_text(encoding="utf-8")
    pasos = re.search(r"export function pasosDeDatos\(\)[^{]*\{(.*?)\n\}", codigo, re.DOTALL)
    assert pasos is not None
    comprobaciones = len(re.findall(r"^\s+node\('", pasos[1], re.MULTILINE))
    milisegundos = (
        comprobaciones * _milisegundos(VERIFICAR, "PLAZO_POR_PASO_MS")
        + _milisegundos(PLAZOS_DE_LAS_SUITES, "PLAZO_SUITE_UNIDAD_MS", exportado=True)
        + _milisegundos(VERIFICAR_DATOS, "PLAZO_PYTHON_MS")
        + _milisegundos(VERIFICAR_DATOS, "PLAZO_HUMO_MS")
    )
    return milisegundos // 1000


class TopesDeLasOrdenesPruebas(unittest.TestCase):
    """El tope de una orden fija es el suyo; el de las fuentes, el general."""

    def test_el_tope_de_verificar_datos_cubre_sus_plazos_internos(self) -> None:
        """Si verificar:datos se da más tiempo por dentro, esta prueba exige subir su tope antes de que lo corte."""
        self.assertEqual(plazos_internos_de_verificar_datos(), 80 * 60)
        (comprobaciones,) = ordenes.COMPROBACIONES
        self.assertEqual(tuple(comprobaciones.orden), ("npm", "run", "verificar:datos"))
        self.assertGreater(comprobaciones.tope, plazos_internos_de_verificar_datos())

    def test_componer_no_tiene_tope_fijo_sino_lo_que_queda_hasta_la_hora_limite(self) -> None:
        """Componer dispone de todo lo que queda hasta la hora límite, menos la reserva de las fases siguientes."""
        self.assertIsNone(ordenes.COMPONER_EL_CATALOGO.tope)
        ahora = 1_000_000.0
        entorno = {hora_limite_del_motor.VARIABLE: str(int(ahora) + 4 * 3600)}
        esperado = math.floor(4 * 3600 - ordenes.RESERVA_TRAS_COMPONER_S)
        self.assertEqual(ordenes.tope_de_componer(entorno, lambda: ahora), esperado)
        self.assertEqual(ordenes.tope_de(ordenes.COMPONER_EL_CATALOGO.orden, 1, entorno, lambda: ahora), esperado)
        self.assertEqual(ordenes.tope_de_componer({}), ordenes.SIN_HORA_LIMITE_S)
        self.assertEqual(ordenes.tope_de_componer({hora_limite_del_motor.VARIABLE: str(int(ahora))}, lambda: ahora), 1)

    def test_el_ciclo_que_agoto_los_90_minutos_habria_tenido_tiempo_de_sobra(self) -> None:
        """Un ciclo empezó a componer unos 50 minutos después del motor y se cortó a los 90 minutos."""
        from plataforma_datos.orquestacion.ejecutor_operativo import PLAZO_CANDIDATO_S

        inicio_del_motor = 1_000_000.0
        entorno = {hora_limite_del_motor.VARIABLE: str(int(inicio_del_motor + PLAZO_CANDIDATO_S))}
        tope = ordenes.tope_de_componer(entorno, lambda: inicio_del_motor + 50 * 60)
        self.assertGreater(tope, 170 * 60)
        self.assertGreater(tope, actualizar.TOPE_POR_ORDEN)

    def test_componer_cubre_cada_medida_con_su_margen(self) -> None:
        """La medida del runner se toma tal cual; la local, llevada al runner lento. Las dos, con el margen.

        Una medida nueva que tarde más se anota en `medidas_del_ciclo` y esta prueba exige revisar el plazo antes de
        que la orden se corte en el ciclo real, como estuvo a punto de pasar en un ciclo real.
        """
        m = medidas_del_ciclo
        redondeo = 5 * 60
        for nombre, medido in (
            ("runner", m.COMPONER_EN_EL_RUNNER_S),
            ("Mac en el runner lento", m.COMPONER_EN_EL_MAC_S * m.PYTHON_EN_EL_RUNNER_LENTO),
        ):
            with self.subTest(medida=nombre):
                self.assertGreater(medido, 0)
                necesario = math.ceil(medido * m.MARGEN / redondeo) * redondeo
                # El caso más justo: el motor empieza el paquete cuando solo queda su reserva (`NECESARIO_S`).
                ahora = 1_000_000.0
                entorno = {hora_limite_del_motor.VARIABLE: str(int(ahora) + hora_limite_del_motor.NECESARIO_S)}
                self.assertGreaterEqual(ordenes.tope_de_componer(entorno, lambda ahora=ahora: ahora), necesario)

    def test_cada_orden_del_paquete_se_ejecuta_con_su_tope(self) -> None:
        """La actualización corta cada orden con el tope que declara; la de una fuente, con el general."""
        casos = [
            (
                orden.orden,
                ordenes.SIN_HORA_LIMITE_S
                if orden is ordenes.COMPONER_EL_CATALOGO
                else orden.tope or actualizar.TOPE_POR_ORDEN,
            )
            for orden in ordenes.ORDENES_DEL_PAQUETE
        ]
        casos.append(([actualizar.PYTHON, "-m", "plataforma_datos.cursos.fuentes.formacion", "descargar"], 45 * 60))
        self.assertIn((ordenes.COMPROBAR_LOS_DATOS, 85 * 60), casos)
        # Sin hora límite en el entorno de la prueba, componer dispone de un día entero.
        self.assertIn((ordenes.COMPONER_EL_CATALOGO.orden, ordenes.SIN_HORA_LIMITE_S), casos)
        for orden, tope in casos:
            with (
                self.subTest(orden=orden),
                mock.patch.object(
                    actualizar, "ejecutar_con_plazo", side_effect=subprocess.TimeoutExpired(orden, tope)
                ) as lanzar,
            ):
                resultado = actualizar.ejecutar_orden(list(orden), Path.cwd())
                self.assertEqual(lanzar.call_args.args[2], tope)
                self.assertEqual(resultado.codigo, actualizar.CODIGO_TIEMPO_AGOTADO)
                self.assertIn(str(tope), resultado.salida)


if __name__ == "__main__":
    unittest.main()
