"""Archivo condicional de un diagnóstico privado con el SDK real y transporte local simulado."""

import hashlib
import io
import json
import os
import tempfile
import unittest
from contextlib import contextmanager, redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

from botocore.exceptions import EndpointConnectionError
from botocore.response import StreamingBody

from plataforma_datos.comun import perfil_web, red
from plataforma_datos.orquestacion import archivo_diagnostico as archivo
from plataforma_datos.orquestacion.identidad_diagnostico import VERSION_PORTABLE, identidad_del_informe
from plataforma_datos.orquestacion.pruebas.test_almacen_s3 import configuracion, http

RUN, RESERVA, INTENTO, DIA, REVISION = "123", "7", "1", "2026-12-01", "a" * 40


class PruebaArchivoDiagnostico(unittest.TestCase):
    """Prueba el prefijo, CAS, recuperación y aislamiento del paso posterior al diagnóstico."""

    def setUp(self) -> None:
        """Prepara el equivalente local al directorio privado del supervisor."""
        temporal = tempfile.TemporaryDirectory()
        self.addCleanup(temporal.cleanup)
        self.raiz = Path(temporal.name).resolve()
        self.trabajos = self.raiz / "trabajos"
        self.trabajo = self.trabajos / f"run-{RUN}-{INTENTO}"
        self.informe = self.trabajo / "diagnostico" / "informe.json"
        self.informe.parent.mkdir(parents=True)
        self.operaciones: list[tuple[str, str]] = []
        self.objetos: dict[str, bytes] = {}
        self.cortar_put = False
        self.competir = False
        self.lectura_posterior = "exacta"
        self.recibo = self.trabajo / "recibo-callback.json"
        self.recibo.write_text(
            json.dumps(
                {"resultado": "rechazado", "error": "actualizacion_no_admitida", "revisionReserva": int(RESERVA)}
            )
        )
        self.generacion = {"revisionCodigo": REVISION, "sha256Manifiesto": "d" * 64}
        self.marca = self.trabajo / "diagnostico-autorizado.json"
        self.marca.write_text(
            json.dumps(
                {
                    "sha256Recibo": hashlib.sha256(self.recibo.read_bytes()).hexdigest(),
                    "dia": DIA,
                    "run": RUN,
                    "revision": REVISION,
                    "generacion": self.generacion,
                }
            )
        )
        (self.trabajo / "diagnostico-iniciado").write_bytes(b"1\n")

    def escribir_informe(self, terminado: bool, *, etapas: int = 1) -> str:
        """Escribe una instantánea del tipo emitido por el motor.

        Returns:
            Huella SHA-256 de los bytes exactos.
        """
        informe = {
            "version": VERSION_PORTABLE,
            "dia": DIA,
            "rechazo": identidad_del_informe(RUN, self.recibo.read_bytes(), self.generacion),
            "revisionCodigo": REVISION,
            "seleccion": "todas",
            "terminado": terminado,
            "estado": "con-errores",
            "etapas": {
                f"validar-{n}": {"estado": "fallida", "causa": "detalle-privado-sintetico"} for n in range(etapas)
            },
        }
        contenido = json.dumps(informe).encode()
        self.informe.write_bytes(contenido)
        return hashlib.sha256(contenido).hexdigest()

    def responder(self, request: object) -> object:
        """Conserva bytes en memoria y simula conflictos o pérdida del acuse.

        Returns:
            Una respuesta HTTP de prueba con cuerpo y ETag.

        Raises:
            EndpointConnectionError: Si se simula la pérdida del acuse de escritura.
        """
        metodo, clave = request.method, request.url.rsplit("/diagnosticos/", 1)
        self.assertEqual(len(clave), 2)
        self.assertEqual(request.headers["User-Agent"], perfil_web.cabeceras_identidad()["User-Agent"])
        for nombre in perfil_web.PISTAS:
            self.assertEqual(request.headers[nombre], perfil_web.cabeceras_identidad()[nombre])
        self.operaciones.append((metodo, clave[1]))
        if metodo == "PUT":
            self.assertEqual(request.headers["If-None-Match"], b"*")
            self.assertNotIn("If-Match", request.headers)
            self.assertNotIn(clave[1], self.objetos)
            self.objetos[clave[1]] = request.body.read()
            if self.cortar_put:
                raise EndpointConnectionError(endpoint_url="https://secreto.example")
            return http(request, 412 if self.competir else 200)
        self.assertEqual(metodo, "GET")
        if clave[1] not in self.objetos or self.lectura_posterior == "ausente":
            return http(request, 404, b"detalle-privado-del-almacen")
        if self.lectura_posterior == "incierta":
            raise EndpointConnectionError(endpoint_url="https://secreto.example")
        contenido = self.objetos[clave[1]]
        if self.lectura_posterior == "alterada":
            contenido = contenido[:-1] + b" "
        respuesta = http(request, 200, contenido)
        respuesta.headers["etag"] = '"no-es-una-huella"'
        return respuesta

    @contextmanager
    def cliente_sintetico(self) -> object:
        """Intercepta solo HTTP del cliente real antes de cualquier envío.

        Yields:
            Cliente de configuración sintética con GET y PUT simulados.
        """
        pausas = red.PausasPorDominio(lambda: 0.0, lambda _s: None)
        with (
            archivo.AlmacenS3(configuracion()) as almacen,
            mock.patch.object(almacen._cliente._endpoint.http_session, "send", side_effect=self.responder),
            mock.patch.object(StreamingBody, "set_socket_timeout"),
            mock.patch.object(red, "PAUSAS", pausas),
            mock.patch.object(archivo, "configuracion_privada", return_value=configuracion()),
            mock.patch.object(archivo, "AlmacenS3", return_value=almacen),
        ):
            yield almacen

    def cli(self, *argumentos: str) -> tuple[int, str]:
        """Coteja los mensajes visibles en ejecución.

        Returns:
            Código del CLI y su salida combinada.
        """
        salida = io.StringIO()
        with redirect_stdout(salida), redirect_stderr(salida):
            resultado = archivo.main(list(argumentos))
        self.assertNotIn("detalle-privado", salida.getvalue())
        self.assertNotIn(str(self.raiz), salida.getvalue())
        self.assertNotIn("secreto", salida.getvalue())
        return resultado, salida.getvalue()

    def guardar(self) -> tuple[int, str]:
        """Invoca el mismo comando que el workflow.

        Returns:
            Código y texto saneado del paso.
        """
        return self.cli("guardar", str(self.trabajos), REVISION, RUN, INTENTO)

    def test_instantaneas_parcial_y_final_se_recuperan_por_huella(self) -> None:
        """La final no pisa el parcial y repetir el mismo informe evita un segundo PUT."""
        parcial = self.escribir_informe(terminado=False)
        contenido_parcial = self.informe.read_bytes()
        with self.cliente_sintetico():
            self.assertEqual(self.guardar()[0], 0)
        final = self.escribir_informe(terminado=True)
        with self.cliente_sintetico():
            self.assertEqual(self.guardar()[0], 0)
        with self.cliente_sintetico():
            self.assertEqual(self.guardar()[0], 0)
        destino = self.raiz / "recuperado.json"
        mascara = os.umask(0o022)
        try:
            with self.cliente_sintetico():
                self.assertEqual(self.cli("leer", RUN, RESERVA, INTENTO, parcial, str(destino))[0], 0)
        finally:
            os.umask(mascara)
        self.assertEqual(destino.read_bytes(), contenido_parcial)
        self.assertEqual(json.loads(destino.read_bytes())["dia"], DIA)
        self.assertEqual(destino.stat().st_mode & 0o777, 0o600)
        self.assertEqual(
            [metodo for metodo, _ in self.operaciones], ["GET", "PUT", "GET", "GET", "PUT", "GET", "GET", "GET"]
        )
        base = f"v1/{RUN}/{RESERVA}/{INTENTO}/"
        self.assertEqual(set(self.objetos), {f"{base}{parcial}.json", f"{base}{final}.json"})

    def test_acuse_perdido_se_reconcilia_en_la_misma_invocacion(self) -> None:
        """Un GET exacto confirma el efecto incluso con un informe mayor que un control ordinario."""
        huella = self.escribir_informe(terminado=False, etapas=160)
        contenido = self.informe.read_bytes()
        self.assertGreater(len(contenido), 8192)
        self.cortar_put = True
        with self.cliente_sintetico():
            self.assertEqual(self.guardar(), (0, "diagnostico_archivo=verificado\n"))
        clave = f"v1/{RUN}/{RESERVA}/{INTENTO}/{huella}.json"
        self.assertEqual(self.operaciones, [("GET", clave), ("PUT", clave), ("GET", clave)])
        self.assertEqual(self.objetos, {clave: contenido})
        self.assertEqual(json.loads(self.objetos[clave])["dia"], DIA)
        with self.cliente_sintetico():
            self.assertEqual(self.guardar()[0], 0)
        self.assertEqual(self.operaciones[-1], ("GET", clave))
        self.assertEqual(sum(metodo == "PUT" for metodo, _ in self.operaciones), 1)

    def test_acuse_perdido_con_lectura_sin_cotejo_avisa_sin_repetir_put(self) -> None:
        """Una lectura incierta, alterada o ausente no confirma el archivo ni autoriza otra escritura."""
        huella = self.escribir_informe(terminado=True)
        self.cortar_put = True
        clave = f"v1/{RUN}/{RESERVA}/{INTENTO}/{huella}.json"
        for estado in ("incierta", "alterada", "ausente"):
            with self.subTest(estado=estado):
                self.objetos.clear()
                self.operaciones.clear()
                self.lectura_posterior = estado
                with self.cliente_sintetico():
                    self.assertEqual(self.guardar(), (1, "diagnostico_archivo=no-confirmado\n"))
                self.assertEqual(self.operaciones, [("GET", clave), ("PUT", clave), ("GET", clave)])
                self.assertEqual(self.objetos, {clave: self.informe.read_bytes()})

    def test_conflicto_412_exige_cotejar_bytes(self) -> None:
        """Una creación concurrente compatible requiere exactamente el mismo contenido."""
        huella = self.escribir_informe(terminado=True)
        self.competir = True
        with self.cliente_sintetico():
            self.assertEqual(self.guardar()[0], 0)
        clave = f"v1/{RUN}/{RESERVA}/{INTENTO}/{huella}.json"
        self.objetos[clave] = b"contenido-privado-corrupto"
        with self.cliente_sintetico():
            self.assertEqual(self.guardar()[0], 1)
        destino = self.raiz / "corrupto.json"
        with self.cliente_sintetico():
            self.assertEqual(self.cli("leer", RUN, RESERVA, INTENTO, huella, str(destino))[0], 1)
        self.assertFalse(destino.exists())

    def test_sin_entrada_acreditada_no_abre_cliente(self) -> None:
        """Ausencia, otro intento, otra revisión o un recibo cambiado no consumen secretos."""
        with mock.patch.object(archivo, "configuracion_privada") as configurar:
            self.assertEqual(self.guardar(), (2, "diagnostico_archivo=omitido\n"))
            self.escribir_informe(terminado=False)
            self.assertEqual(self.cli("guardar", str(self.trabajos), REVISION, RUN, "2")[0], 1)
            self.assertEqual(self.cli("guardar", str(self.trabajos), "b" * 40, RUN, INTENTO)[0], 1)
            self.recibo.write_text('{"resultado":"validado"}')
            self.assertEqual(self.guardar()[0], 1)
            self.assertEqual(self.cli("leer", "1/../2", RESERVA, INTENTO, "a" * 64, str(self.raiz / "no"))[0], 1)
            configurar.assert_not_called()

    def test_no_archiva_ni_recupera_v2_fuera_de_la_identidad(self) -> None:
        """La misma huella solo se recupera bajo la reserva del recibo acreditado."""
        self.escribir_informe(terminado=True)
        informe = json.loads(self.informe.read_bytes())
        informe["rechazo"]["revisionReserva"] += 1
        contenido = json.dumps(informe).encode()
        digest = hashlib.sha256(contenido).hexdigest()
        self.informe.write_bytes(contenido)
        with mock.patch.object(archivo, "configuracion_privada") as configurar:
            self.assertEqual(self.guardar()[0], 1)
            configurar.assert_not_called()
        self.objetos[f"v1/{RUN}/{RESERVA}/{INTENTO}/{digest}.json"] = contenido
        destino = self.raiz / "falsa.json"
        with self.cliente_sintetico():
            self.assertEqual(self.cli("leer", RUN, RESERVA, INTENTO, digest, str(destino))[0], 1)
        self.assertFalse(destino.exists())

    def test_lectura_legacy_sin_identidad_portable(self) -> None:
        """Los informes antiguos siguen descargándose por prefijo y huella verificables."""
        self.escribir_informe(terminado=True)
        informe = json.loads(self.informe.read_bytes())
        del informe["rechazo"]
        informe["version"] = 1
        contenido = json.dumps(informe).encode()
        digest = hashlib.sha256(contenido).hexdigest()
        self.objetos[f"v1/{RUN}/{RESERVA}/{INTENTO}/{digest}.json"] = contenido
        destino = self.raiz / "archivo.json"
        with self.cliente_sintetico():
            self.assertEqual(self.cli("leer", RUN, RESERVA, INTENTO, digest, str(destino))[0], 0)
        self.assertEqual(destino.read_bytes(), contenido)
