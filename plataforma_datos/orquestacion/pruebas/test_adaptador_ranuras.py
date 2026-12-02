"""El adaptador del montaje usa la identidad del inventario y los controles vigentes."""

import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from plataforma_datos.orquestacion.adaptador_ranuras import AdaptadorRanuras, leer_selector_version
from plataforma_datos.orquestacion.contrato_activacion import ErrorActivacion
from plataforma_datos.orquestacion.pruebas.test_activacion_ranuras import (
    ANCLA,
    CURSOS,
    DEPLOYMENT,
    DEPLOYMENT_NUEVO,
    NUEVA,
    REFERENCIA,
    VERSION,
)


class AdaptadorRanurasTest(unittest.TestCase):
    """La CLI y Cloudflare se sustituyen solo en sus fronteras, sin red."""

    def setUp(self) -> None:
        """Prepara una configuración y un montaje sintéticos en un directorio temporal."""
        self.temporal = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporal.cleanup)
        raiz = Path(self.temporal.name).resolve()
        ejecucion = SimpleNamespace(checkout=raiz, solicitud_id=REFERENCIA["solicitudId"])
        config = SimpleNamespace(
            ejecucion=ejecucion,
            configuracion_cloudflare=raiz / "principal.json",
            configuracion_cloudflare_cursos=raiz / "cursos.json",
            origen_publico="https://ejemplo.test",
        )
        self.base = SimpleNamespace(configuracion=config, directorio=raiz, operar=Mock())
        self.cliente = SimpleNamespace(
            observar_construccion=Mock(return_value=VERSION), comprobar_manifiesto_web=Mock()
        )
        self.recursos = {"principal/A": {"sha256Inventario": "a" * 64}, "principal/B": {"sha256Inventario": "b" * 64}}
        self.adaptador = AdaptadorRanuras(self.base, raiz / "montaje", ANCLA, self.recursos, (self.cliente, "c" * 64))

    def test_subida_pasa_identidad_por_archivo_privado_y_coteja_el_acuse(self) -> None:
        """Una respuesta de otro inventario no identifica la subida y no provoca repetición."""

        def ejecutar(argumentos: list[str], _cwd: Path, _plazo: int, entorno: dict) -> SimpleNamespace:
            archivo = Path(argumentos[-1])
            self.assertEqual(archivo.stat().st_mode & 0o777, 0o600)
            solicitud = json.loads(archivo.read_bytes())
            self.assertEqual(solicitud["recurso"], "principal/A")
            self.assertEqual(solicitud["sha256Pareja"], ANCLA["sha256Pareja"])
            self.assertNotIn("ACTIONS_ID_TOKEN_REQUEST_TOKEN", entorno)
            return SimpleNamespace(
                returncode=0,
                stdout=json.dumps(
                    {
                        "version": 1,
                        "recurso": "principal/A",
                        "sha256Pareja": ANCLA["sha256Pareja"],
                        "sha256Inventario": self.recursos["principal/A"]["sha256Inventario"],
                        "versionId": NUEVA,
                    }
                ),
            )

        with patch(
            "plataforma_datos.orquestacion.adaptador_ranuras.ejecutar_con_plazo", side_effect=ejecutar
        ) as proceso:
            self.assertEqual(self.adaptador.subir_intermedio(), NUEVA)
            proceso.assert_called_once()

    def test_selector_procede_del_uuid_y_bytes_canonicos(self) -> None:
        """Una huella o UUID distintos no identifican la versión que se pretende relevar."""
        selector = "export const ranuraActiva = 'B';\n"
        salida = {
            "versionId": VERSION,
            "selector": selector,
            "sha256Selector": hashlib.sha256(selector.encode()).hexdigest(),
        }
        with patch("plataforma_datos.orquestacion.adaptador_ranuras.ejecutar_con_plazo") as proceso:
            proceso.return_value = SimpleNamespace(returncode=0, stdout=json.dumps(salida))
            self.assertEqual(leer_selector_version(self.base, VERSION), selector.encode())
            salida["sha256Selector"] = "f" * 64
            proceso.return_value = SimpleNamespace(returncode=0, stdout=json.dumps(salida))
            with self.assertRaises(ErrorActivacion):
                leer_selector_version(self.base, VERSION)

    def test_busqueda_y_despliegue_usan_inventario_y_deployment_exactos(self) -> None:
        """La búsqueda no confunde el selector final con el intermedio."""
        self.base.operar.return_value = {
            "versiones": [
                {"versionId": NUEVA, "tag": REFERENCIA["solicitudId"], "message": "a" * 64},
                {"versionId": VERSION, "tag": REFERENCIA["solicitudId"], "message": "b" * 64},
            ]
        }
        self.assertEqual(self.adaptador.buscar_intermedio(), [NUEVA])
        self.adaptador.promover_intermedio(NUEVA, DEPLOYMENT)
        self.base.operar.assert_called_with(
            "desplegar", servicio="principal", versionId=NUEVA, anteriorDeploymentId=DEPLOYMENT
        )

    def test_comprueba_las_dos_versiones_y_el_manifiesto_anterior(self) -> None:
        """No autoriza continuar si la pareja de servicios ha cambiado."""
        from plataforma_datos.orquestacion.lectura_activacion import CURSOS as SERVICIO_CURSOS

        def servido(_base: object, servicio: object) -> dict:
            return CURSOS if servicio is SERVICIO_CURSOS else {"versionId": VERSION, "deploymentId": DEPLOYMENT}

        with patch("plataforma_datos.orquestacion.adaptador_ranuras.desplegado", side_effect=servido):
            self.adaptador.comprobar_anterior(ANCLA, CURSOS)
            self.cliente.comprobar_manifiesto_web.assert_called_once()
            self.cliente.observar_construccion.return_value = NUEVA
            with self.assertRaises(ErrorActivacion):
                self.adaptador.comprobar_anterior(ANCLA, CURSOS)
        self.assertNotEqual(DEPLOYMENT, DEPLOYMENT_NUEVO)
